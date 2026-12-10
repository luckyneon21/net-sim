// packages/orchestrator/src/diagnostics.ts
import type {
  DiagnosticCheck,
  DiagnosticResult,
  DiagnosticStep,
  NodeId,
  OrchestratorEvent,
} from "@net-sim/contracts";
import { ConsoleBridge, runConsoleCommand } from "./console";
import { AttackManager, firstIpv4, macOf } from "./attacks";

// AI-tutor backend: шлёт команды в консоль VM и парсит реальный вывод.
// Каждый шаг хранит consoleOutput — UI показывает его в раскрывающемся блоке.
export class Diagnostics {
  constructor(
    private consoles: Map<NodeId, ConsoleBridge>,
    private attacks: AttackManager,
    private emit: (ev: OrchestratorEvent) => void,
  ) {}

  async run(nodeId: NodeId, check: DiagnosticCheck, targetNodeId?: NodeId): Promise<DiagnosticResult> {
    const result = await this.dispatch(nodeId, check, targetNodeId);
    this.emit({ type: "diagnostic.result", nodeId, result });
    return result;
  }

  private consoleOf(nodeId: NodeId): ConsoleBridge {
    const c = this.consoles.get(nodeId);
    if (!c) throw new Error(`нет консоли узла ${nodeId} (VM запущена?)`);
    return c;
  }

  private async dispatch(
    nodeId: NodeId,
    check: DiagnosticCheck,
    targetNodeId?: NodeId,
  ): Promise<DiagnosticResult> {
    switch (check) {
      case "interfaces":
        return this.checkInterfaces(nodeId);
      case "routes":
        return this.checkRoutes(nodeId);
      case "connectivity":
        return this.checkConnectivity(nodeId, targetNodeId);
      case "attack-success":
        return this.checkAttack(nodeId, true);
      case "defense-active":
        return this.checkAttack(nodeId, false);
    }
  }

  /** Интерфейсы подняты и адреса назначены. */
  private async checkInterfaces(nodeId: NodeId): Promise<DiagnosticResult> {
    const c = this.consoleOf(nodeId);
    const out = await runConsoleCommand(c, "ip -o addr show", 6000);
    const steps: DiagnosticStep[] = [];
    const lines = out.split("\n").filter((l) => l.trim());
    let upCount = 0;
    for (const line of lines) {
      const m = /^\d+:\s+(\S+)\s+/.exec(line);
      const name = m?.[1] ?? "?";
      if (name === "lo") continue;
      const hasInet = /inet\s+\d+\.\d+\.\d+\.\d+\//.test(line);
      if (hasInet) upCount++;
      steps.push({
        name: `iface ${name}`,
        passed: hasInet,
        detail: hasInet ? "интерфейс поднят, IPv4 назначен" : "нет IPv4-адреса",
        consoleOutput: line.trim(),
      });
    }
    const passed = upCount > 0;
    return {
      passed,
      summary: passed ? `${upCount} интерфейс(ов) с IPv4` : "ни один интерфейс не настроен",
      steps,
      hint: passed ? undefined : "Назначь адрес: ip addr add <ip>/<mask> dev eth0 && ip link set eth0 up",
    };
  }

  /** Таблица маршрутизации не пуста. */
  private async checkRoutes(nodeId: NodeId): Promise<DiagnosticResult> {
    const c = this.consoleOf(nodeId);
    const out = await runConsoleCommand(c, "ip route show", 6000);
    const lines = out.split("\n").filter((l) => l.trim());
    const steps: DiagnosticStep[] = lines.map((l) => ({
      name: "route",
      passed: true,
      detail: l.trim(),
      consoleOutput: l.trim(),
    }));
    const hasDefault = lines.some((l) => l.startsWith("default"));
    const passed = lines.length > 0;
    return {
      passed,
      summary: passed ? `${lines.length} маршрут(ов), default: ${hasDefault ? "есть" : "нет"}` : "таблица маршрутов пуста",
      steps,
      hint: hasDefault ? undefined : "Нет default route: ip route add default via <ip шлюза>",
    };
  }

  /** Доступность цели: ping с узла на первый IPv4 цели. */
  private async checkConnectivity(nodeId: NodeId, targetNodeId?: NodeId): Promise<DiagnosticResult> {
    if (!targetNodeId) throw new Error("для connectivity нужен targetNodeId");
    const targetConsole = this.consoleOf(targetNodeId);
    const targetIp = await firstIpv4(targetConsole);
    const steps: DiagnosticStep[] = [];
    if (!targetIp) {
      return {
        passed: false,
        summary: `у цели ${targetNodeId} нет IPv4`,
        steps: [{ name: "resolve target", passed: false, detail: "ip -4 addr show: пусто", consoleOutput: "" }],
        hint: "Настрой адрес на целевом узле (startup-config сценария)",
      };
    }
    steps.push({ name: "resolve target", passed: true, detail: `цель ${targetNodeId} = ${targetIp}` });
    const c = this.consoleOf(nodeId);
    const out = await runConsoleCommand(c, `ping -c 3 -W 2 ${targetIp}`, 12000);
    const m = /(\d+) packets transmitted, (\d+) (?:packets )?received/.exec(out);
    const received = m ? parseInt(m[2] ?? "0", 10) : 0;
    const passed = received > 0;
    steps.push({
      name: "ping",
      passed,
      detail: m ? `${m[1]} sent / ${m[2]} received` : "вывод ping не распознан",
      consoleOutput: out,
    });
    return {
      passed,
      summary: passed ? `${nodeId} достигает ${targetIp}` : `${nodeId} НЕ достигает ${targetIp}`,
      steps,
      hint: passed
        ? undefined
        : "Проверь: адреса в одной подсети? линк up (set_link)? у цели есть обратный маршрут?",
    };
  }

  /** Атака прошла (expectSuccess=true) или защита активна (false). */
  private async checkAttack(nodeId: NodeId, expectSuccess: boolean): Promise<DiagnosticResult> {
    const ctx = this.attacks.lastAttackOn(nodeId);
    if (!ctx) {
      return {
        passed: false,
        summary: "нет контекста атаки",
        steps: [],
        hint: "Сначала запусти атаку: attack.run(attackId, attacker, target) — диагностика проверяет последнюю атаку на этот узел",
      };
    }
    if (ctx.attackId === "syn-flood") return this.checkSynFlood(nodeId, expectSuccess);
    if (ctx.attackId === "arp-spoof") return this.checkArpSpoof(nodeId, ctx.attackerNodeId, expectSuccess);
    return {
      passed: false,
      summary: `диагностика для "${ctx.attackId}" не реализована в MVP`,
      steps: [],
      hint: "Проверь вручную по признакам из урока (curriculum level-4)",
    };
  }

  private async checkSynFlood(nodeId: NodeId, expectSuccess: boolean): Promise<DiagnosticResult> {
    const c = this.consoleOf(nodeId);
    const out = await runConsoleCommand(c, "netstat -an 2>/dev/null | grep -c SYN_RECV", 6000);
    const count = parseInt(out.trim().split("\n").pop() ?? "0", 10) || 0;
    const flooded = count > 3;
    const passed = expectSuccess ? flooded : !flooded;
    return {
      passed,
      summary: `SYN_RECV=${count} — ${flooded ? "таблица полуоткрытых переполнена" : "аномалии нет"}`,
      steps: [
        {
          name: "syn backlog",
          passed,
          detail: expectSuccess
            ? flooded
              ? "атака достигла цели"
              : "ожидался рост SYN_RECV, но его нет"
            : flooded
              ? "защита НЕ активна: SYN_RECV всё ещё растёт"
              : "защита активна: SYN_RECV в норме",
          consoleOutput: out,
        },
      ],
      hint: passed ? undefined : expectSuccess ? "Атака запущена и ещё жива? (hping3 на атакере)" : "Примени ACL на r1 или syncookies на жертве",
    };
  }

  private async checkArpSpoof(
    nodeId: NodeId,
    attackerNodeId: NodeId,
    expectSuccess: boolean,
  ): Promise<DiagnosticResult> {
    const attackerConsole = this.consoleOf(attackerNodeId);
    const attackerMac = await macOf(attackerConsole);
    if (!attackerMac) {
      return {
        passed: false,
        summary: "не удалось узнать MAC атакера",
        steps: [],
        hint: `узел ${attackerNodeId} запущен? есть eth0?`,
      };
    }
    const c = this.consoleOf(nodeId);
    const out = await runConsoleCommand(c, "ip neigh show", 6000);
    const poisoned = out.toLowerCase().includes(attackerMac);
    const passed = expectSuccess ? poisoned : !poisoned;
    return {
      passed,
      summary: poisoned
        ? `ARP-кэш жертвы содержит MAC атакера (${attackerMac})`
        : `MAC атакера в ARP-кэше не найден`,
      steps: [
        {
          name: "arp cache",
          passed,
          detail: expectSuccess
            ? poisoned
              ? "подмена подтверждена"
              : "ожидалась подмена, но кэш чист"
            : poisoned
              ? "защита НЕ активна: кэш всё ещё отравлен"
              : "защита активна: записи соответствуют реальным MAC",
          consoleOutput: out,
        },
      ],
      hint: passed ? undefined : expectSuccess ? "Атака arp-spoof запущена? жертва общалась с сетью после старта атаки?" : "Примени static ARP: ip neigh replace <ip> lladdr <mac> dev eth0",
    };
  }
}
