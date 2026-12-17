// scripts/test-builtin-switch.ts
// Тест L2-форвардинга встроенного свитча без QEMU: эмулируем две VM
// UDP-сокетами (совместимо с QEMU socket-netdev) и проверяем flood/unicast.
//
//   node --import tsx scripts/test-builtin-switch.ts

import dgram from "node:dgram";
import { BuiltinSwitchManager } from "../packages/orchestrator/src/builtinSwitch";

const PORT1 = 23901; // link1: h1 listen :PORT1, свитч connect
const PORT2 = 23902; // link2: свитч listen :PORT2, h2 connect

const MAC_A = "02:00:00:00:00:0a";
const MAC_B = "02:00:00:00:00:0b";
const BCAST = "ff:ff:ff:ff:ff:ff";

function frame(dst: string, src: string, payload = 0x42): Buffer {
  const f = Buffer.alloc(60, payload);
  Buffer.from(dst.replaceAll(":", ""), "hex").copy(f, 0);
  Buffer.from(src.replaceAll(":", ""), "hex").copy(f, 6);
  f.writeUInt16BE(0x0800, 12);
  return f;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let failed = 0;
const check = (name: string, cond: boolean, extra = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? `  (${extra})` : ""}`);
  if (!cond) failed++;
};

// --- эмуляция VM h1: listen-сторона (как QEMU -netdev socket,listen) ---
const h1 = dgram.createSocket("udp4");
const h1Got: Buffer[] = [];
let h1Peer: dgram.RemoteInfo | null = null;
h1.on("message", (msg, rinfo) => {
  h1Got.push(Buffer.from(msg));
  h1Peer = rinfo; // как QEMU listen: запоминаем пира из входящего
});
h1.bind(PORT1);

// --- эмуляция VM h2: connect-сторона (как QEMU -netdev socket,connect) ---
const h2 = dgram.createSocket("udp4");
const h2Got: Buffer[] = [];
h2.on("message", (msg) => h2Got.push(Buffer.from(msg)));
h2.bind(0);

await sleep(300);

const emit = () => {};
const sw = new BuiltinSwitchManager(emit);
sw.create("sw1", "Builtin Switch");
// link1: a=h1 (listen), b=sw (connect) — свитч знает пира сразу, шлёт probe
sw.attachPort("sw1", { linkId: "link-1", netId: "net-link-1", devId: "nic-link-1", port: PORT1, role: "connect" });
// link2: a=sw (listen), b=h2 (connect) — свитч слушает PORT2
sw.attachPort("sw1", { linkId: "link-2", netId: "net-link-2", devId: "nic-link-2", port: PORT2, role: "listen" });
await sleep(300);

// probe дошёл до h1 и запомнил адрес свитча
check("probe: h1 получил probe-фрейм и узнал пира", h1Got.length >= 1 && h1Peer !== null);

// 1) h2 шлёт broadcast -> свитч учит MAC_B за link-2 и флудит в link-1
h2.send(frame(BCAST, MAC_B), PORT2, "127.0.0.1");
await sleep(300);
check("flood: broadcast от h2 доставлен h1", h1Got.length >= 2);

// 2) h1 отвечает unicast на MAC_B -> только в link-2 (не флуд)
const before = h1Got.length;
h1.send(frame(MAC_B, MAC_A), h1Peer!.port, h1Peer!.address);
await sleep(300);
check("unicast: ответ h1 доставлен h2", h2Got.length === 1, `h2Got=${h2Got.length}`);
check("unicast: НЕ ушёл обратно в h1", h1Got.length === before);

// 3) unknown unicast (MAC_C) -> флуд в оба порта
const MAC_C = "02:00:00:00:00:0c";
const b1 = h1Got.length, b2 = h2Got.length;
h2.send(frame(MAC_C, MAC_B), PORT2, "127.0.0.1");
await sleep(300);
check("unknown unicast: флуд в h1", h1Got.length === b1 + 1);
check("unknown unicast: НЕ вернулся в h2 (входной порт)", h2Got.length === b2);

// 4) линк down/up: set_link false блокирует форвардинг
sw.setPortUp("sw1", "link-2", false);
const d1 = h1Got.length;
h2.send(frame(BCAST, MAC_B), PORT2, "127.0.0.1");
await sleep(300);
check("link down: порт приёмного линка не принимает (drop)", h1Got.length === d1);
sw.setPortUp("sw1", "link-2", true);

// 5) detach: после удаления линка флуду некуда идти, таблица почищена
sw.detachPort("sw1", "link-1");
const e1 = h1Got.length, e2 = h2Got.length;
h2.send(frame(MAC_A, MAC_B), PORT2, "127.0.0.1"); // MAC_A был за link-1
await sleep(300);
check("detach: h1 ничего не получает", h1Got.length === e1);
check("detach: вычищенный MAC не «залип»", h2Got.length === e2);

sw.destroyAll();
h1.close();
h2.close();
await sleep(200);
console.log(`\nИТОГ: ${failed === 0 ? "все проверки PASS" : `${failed} FAIL`}`);
process.exit(failed ? 1 : 0);
