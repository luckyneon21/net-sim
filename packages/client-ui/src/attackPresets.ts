// packages/client-ui/src/attackPresets.ts
// Зеркало scenarios/attack-presets.json для палитры атак.
// Источник истины — файл в scenarios/ (его читает orchestrator);
// здесь дублируется только для отображения. MVP-реализация: первые 4.
import type { AttackPreset } from "@net-sim/contracts";

export const ATTACK_PRESETS: AttackPreset[] = [
  {
    id: "syn-flood",
    name: "SYN flood",
    description: "Шторм TCP SYN (hping3): переполнение таблицы полуоткрытых соединений жертвы.",
    minAttackers: 1,
    estimatedSec: 60,
  },
  {
    id: "arp-spoof",
    name: "ARP spoofing",
    description: "Gratuitous ARP (scapy): кэш жертвы связывает IP подсети с MAC атакера.",
    minAttackers: 1,
    estimatedSec: 45,
  },
  {
    id: "mac-flood",
    name: "MAC flooding",
    description: "Кадры со случайным source MAC (scapy): переполнение CAM-таблицы сегмента.",
    minAttackers: 1,
    estimatedSec: 45,
  },
  {
    id: "brute-force",
    name: "SSH brute-force",
    description: "Подбор пароля по словарю (hydra) к sshd жертвы.",
    minAttackers: 1,
    estimatedSec: 90,
  },
  {
    id: "dhcp-starvation",
    name: "DHCP starvation",
    description: "Исчерпание пула DHCP (следующий спринт).",
    minAttackers: 1,
    estimatedSec: 60,
  },
  {
    id: "dns-spoof",
    name: "DNS spoofing",
    description: "Подмена DNS-ответов (следующий спринт).",
    minAttackers: 1,
    estimatedSec: 60,
  },
  {
    id: "mitm",
    name: "MITM",
    description: "Комбинированный перехват ARP+forwarding (следующий спринт).",
    minAttackers: 1,
    estimatedSec: 120,
  },
  {
    id: "vlan-hopping",
    name: "VLAN hopping",
    description: "Double-tagging через транк (следующий спринт).",
    minAttackers: 1,
    estimatedSec: 90,
  },
];

// Реализовано в orchestrator этого спринта (см. packages/orchestrator/src/attacks.ts)
export const IMPLEMENTED_ATTACKS = new Set(["syn-flood", "arp-spoof", "mac-flood", "brute-force"]);
