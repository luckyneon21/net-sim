# net-sim Desktop

**Полностью офлайн десктопный сетевой эмулятор + cyber-range для обучения.**
Аналог GNS3/EVE-NG, но локальное приложение без сервера: реальные сетевые ОС в виртуальных машинах (QEMU/KVM/WHPX), живые консоли, атаки на топологии в изолированной песочнице, учебный трек «с нуля до обороны от сетевых атак».

> Актуальная концепция: [docs/CONCEPT-v3.md](docs/CONCEPT-v3.md)
> Старая концепция (браузерный симулятор): [docs/archive/](docs/archive/)

## Возможности

- Топология из реальных VM: FRRouting, VyOS, Open vSwitch, Linux-host, pfSense/OPNsense, Kali, ReactOS (все open-source образы — в комплекте)
- Готовые топологии от автора + редактор своих
- Живые консоли каждой VM (xterm.js), пауза VM и всей топологии (QMP)
- Packet capture на любом линке → .pcap → Wireshark
- Библиотека атак в изолированной песочнице (ARP spoofing, SYN flood, DHCP starvation, MITM и др.)
- AI-tutor: диагностика по реальному выводу команд
- Учебный трек из 5 уровней: от основ TCP/IP до самостоятельной обороны

## Структура

```
packages/contracts    — общие типы IPC (chief)
packages/orchestrator — управление QEMU/VM: QMP, линки, консоли, pcap (sub-B)
packages/client-ui    — React-интерфейс: canvas-топология, консоли (sub-A)
packages/app-electron — Electron-оболочка (sub-A)
templates/            — JSON-шаблоны узлов
scenarios/            — готовые топологии + сценарии атак
curriculum/           — учебный трек: уроки, лабы, тесты
scripts/              — build-images.sh и утилиты
docs/                 — концепция, промпты, архив
```

## Сборка образов VM

```bash
# требования: qemu-img, qemu-system-x86_64, curl
./scripts/build-images.sh list   # список целей
./scripts/build-images.sh all    # собрать все образы в images/
```

## Команда

- **chief (Kimi №1)** — contracts, архитектура, интеграция
- **sub-A (Kimi №2)** — client-ui, app-electron
- **sub-B (ChatGPT)** — orchestrator

Промпты для AI-помощников: [docs/prompts/](docs/prompts/)

## Платформы

Windows 10/11 (QEMU + WHPX) и Linux (QEMU + KVM). macOS — после MVP.

## Лицензии образов

В комплекте — только open-source ОС. Windows и Cisco/Juniper образы не распространяются: пользователь импортирует свои через Import Wizard.
