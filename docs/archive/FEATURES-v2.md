# Фичи v2 — Network Debugger, Multiplayer, AI-tutor (АРХИВ)

> Дата: 2026-11-20
> Статус: **архив эпохи v2 (браузерный симулятор)**. Актуальная концепция: docs/CONCEPT-v3.md.

## 1. Network Debugger (пункт 1)

### Что это
Возможность остановить симуляцию, посмотреть состояние любого устройства (ARP-таблицу, MAC-таблицу, маршруты) и шагать по тикам.

### Новые Action
```ts
{ type: "sim.pause" }      // остановить симуляцию
{ type: "sim.resume" }     // продолжить
{ type: "sim.step_one" }   // выполнить ровно 1 тик и остановиться
{ type: "device.inspect"; id: DeviceId } // запросить состояние устройства
```

### Новые ServerMessage
```ts
{ t: "device_state"; state: DeviceState }  // ответ на inspect
{ t: "sim.paused"; tick: Tick }
{ t: "sim.resumed"; tick: Tick }
```

### Типы состояния устройства
```ts
interface DeviceState {
  deviceId: DeviceId;
  kind: DeviceKind;
  interfaces: InterfaceState[];  // MAC, IP, up/down, rx/tx counters
  arpTable?: ArpEntry[];         // host & router
  macTable?: MacEntry[];         // switch
  routes?: RouteEntry[];         // router
  aclHits?: AclHit[];            // firewall
}
```

### Как работало в sim-core
- `Simulation.state`: `"running" | "paused" | "step"`
- `Simulation.step()`: если `paused` — ничего не делает; если `step` — выполняет 1 тик и переходит в `paused`
- `Simulation.inspectDevice(id)`: возвращает `Device.getState()` — сериализованное состояние

---

## 4. Multiplayer (пункт 4)

См. отдельный архивный документ: `docs/archive/multiplayer-concept.md`.

---

## 5. AI-tutor (пункт 5)

### Что это
Когда студент нажимает «Почему не работает?» — система анализирует текущее состояние симуляции и объясняет проблему.

### DiagnosticRequest / Result (архив)
```ts
interface DiagnosticRequest {
  check: "ping" | "connectivity" | "dhcp" | "dns";
  src: DeviceId;
  dst: DeviceId;
}

interface DiagnosticResult {
  passed: boolean;
  summary: string;
  steps: DiagnosticStep[];
  hint?: string;
}

interface DiagnosticStep {
  name: string;
  passed: boolean;
  detail: string;
  deviceState?: DeviceState;
}
```

### Как работало в sim-core
- `Simulation.runDiagnostic(req)` — правило-фильтр:
  1. **devices_exist** — существуют ли устройства
  2. **interfaces_up** — интерфейсы включены?
  3. **l2_reachability** — одна сеть? (ARP)
  4. **l3_route** — разные сети? Есть ли роутер с маршрутом?
  5. **link_up** — линк активен?
  6. **arp_resolution** — ARP-таблица заполнена?
- Каждый шаг возвращает `passed` + `detail` + `deviceState`
- `hint` — rule-based

### Пример вывода
```
✓ devices_exist: Both devices exist
✓ interfaces_up: Interfaces are up
✗ l3_route: No route to 10.0.20.3 on router R1
💡 Hint: На роутере R1 нет маршрута в сеть 10.0.20.0/24.
   Добавьте: ip route 10.0.20.0/24 via direct eth1
```
