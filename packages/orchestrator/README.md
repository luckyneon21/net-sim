# @net-sim/orchestrator

Ядро эмуляции net-sim Desktop. Локальный Node.js sidecar, управляющий реальными VM через QEMU/QMP.

**Зона ответственности: sub-B (ChatGPT).** Контракты — в `@net-sim/contracts`, меняет только chief.

Задачи: QMP-клиент, жизненный цикл VM, виртуальные линки (socket netdev), консоль-мост serial→TCP, packet capture (filter-dump), диагностика через парсинг консоли, библиотека атак.

Промпт с полным заданием: [docs/prompts/sub-B-v3.md](../../docs/prompts/sub-B-v3.md)
Концепция: [docs/CONCEPT-v3.md](../../docs/CONCEPT-v3.md)
