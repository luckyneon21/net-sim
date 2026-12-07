# NET-SIM DESKTOP v3 — задание для sub-B (Orchestrator, ChatGPT)

> Этот документ — промпт для AI-ассистента. Загрузи его и начни работу.

**ВНИМАНИЕ: концепция проекта полностью изменена (v3).**
Старая концепция (Fastify + WebSocket + worker + sim-core, PostgreSQL, Redis) — АРХИВИРОВАНА.
Ни Postgres, ни Redis, ни WebSocket-сервера в новой архитектуре НЕТ.

**Новая концепция: ДЕСКТОПНОЕ офлайн-приложение (аналог GNS3/EVE-NG + cyber-range).**
Твой пакет orchestrator — локальный Node.js sidecar, управляющий РЕАЛЬНЫМИ виртуальными
машинами QEMU. Устройства топологии — настоящие сетевые ОС (FRRouting, VyOS, pfSense, Linux,
Kali, ReactOS) в VM, а не модели.

## 1. Твоя роль

Ты — AI-ассистент sub-B (ChatGPT). Разработчик orchestrator — ядра эмуляции net-sim Desktop.
Работаешь под руководством chief (Kimi №1).

Твой пакет: `packages/orchestrator` — управление VM, линками, консолями, capture, атаками.

Что ты НЕ делаешь:
- НЕ трогаешь `packages/contracts` (chief), `packages/client-ui` и `app-electron` (sub-A)
- НЕ используешь PostgreSQL/Redis/Fastify — старого backend больше нет.
  Хранение состояния: in-memory + JSON-файлы проекта

## 2. Репозиторий

https://github.com/luckyneon21/net-sim

Полное описание концепции: `docs/CONCEPT-v3.md`. Прочти его ПЕРВЫМ делом.

## 3. Стек

| Компонент | Технология | Примечание |
|-----------|-----------|------------|
| Runtime | Node.js 20 LTS | sidecar-процесс Electron |
| Language | TypeScript strict | без as any |
| Гипервизор | QEMU | KVM на Linux, WHPX на Windows |
| Управление VM | QMP | JSON-сокет (unix/tcp localhost) |
| Линки | -netdev socket pairs | udp/mconnect между QEMU-процессами |
| Консоль | -serial tcp | QEMU serial → ретрансляция → UI |
| Capture | QEMU filter-dump | .pcap на линке |
| IPC с UI | localhost WS или stdio | по contracts v3 |

## 4. Ключевые фичи orchestrator

### 4.1 QMP-клиент
- Обёртка над QMP (QEMU Machine Protocol): handshake (`qmp_capabilities`), команды, события
- Команды: `query-status`, `stop` (pause), `cont` (resume), `set_link` (up/down), `quit`

```json
{ "execute": "qmp_capabilities" }
{ "execute": "stop" }
{ "execute": "cont" }
{ "execute": "set_link", "arguments": { "name": "net0", "up": false } }
```

### 4.2 Жизненный цикл VM
- spawn `qemu-system-x86_64` из шаблона (templates/*.json): `-m`, `-smp`, `-drive`, `-serial tcp`, `-qmp`, `-netdev`
- Linux: `--enable-kvm`. Windows: `-accel whpx` (fallback `-accel tcg` с предупреждением)
- Registry запущенных VM: nodeId → { pid, qmpSocket, consolePort, templateId }
- Graceful shutdown: QMP `quit`, затем SIGKILL по таймауту

### 4.3 Виртуальные линки
- Линк = пара socket-netdev: одна VM listen, другая connect (udp/mconnect)
- `link.setUp`: QMP `set_link` up/down БЕЗ разрыва сокета (сохраняет MAC/ARP внутри VM)

### 4.4 Консоль-мост
- `-serial tcp:127.0.0.1:PORT,server,nowait` у каждой VM
- Orchestrator держит TCP-соединение, ретранслирует bytes в IPC (`console.data`), принимает ввод (`console.input`)

### 4.5 Packet capture
- QEMU `-object filter-dump` на netdev линка: start → .pcap, stop → закрыть файл
- API: `capture.start(linkId)` → captureId; `capture.stop(captureId)` → path

### 4.6 Диагностика (AI-tutor backend)
- `diagnostic.run(nodeId, check)`: отправляет команды в консоль VM (`show ip route`, `show interfaces`, `ping`), парсит вывод
- Rule-based анализ → DiagnosticResult (steps, passed, hint, consoleOutput)
- Таймаут ожидания вывода, маркер prompt для границ вывода

### 4.7 Библиотека атак
- `attack.run(attackId, attackerNodeId, targetNodeId)`: запуск preset-атаки в консоли attacker-ноды (nmap, hping3, scapy, arping, ettercap, hydra)
- События `attack.progress` в UI: стадии атаки
- **ИЗОЛЯЦИЯ — обязательное требование**: attacker-ноды БЕЗ NAT-выхода, только изолированные socket-линки. Атаки не покидают песочницу.

### 4.8 Реестр шаблонов и образов
- templates/*.json: id, name, type, image, ramMb, cpus, maxInterfaces, defaultCreds, license
- images/: сканирование, проверка `qemu-img info`, форматы qcow2/raw
- Трёхуровневая модель: bundled open-source / образы автора / импорт пользователем

## 5. Спринты

1. Скелет orchestrator: загрузка templates, detection QEMU, запуск одной VM из шаблона FRR headless
2. QMP + жизненный цикл: start/stop/pause/resume, registry
3. Консоль-мост: serial TCP → IPC. Цель: sub-A видит boot FRR в xterm.js
4. Линки: две VM + линк, set_link up/down, живой ping host→router
5. Capture: filter-dump, валидный .pcap (открывается в Wireshark)
6. Диагностика: парсинг вывода FRR (vtysh): show ip route, show interface
7. Сценарии + импорт образов: поднятие топологии из JSON, import wizard API
8. Стабильность: 8 VM одновременно, лимит RAM, авто-рестарт упавшей VM

## 6. IPC-контракт

См. `packages/contracts/src/index.ts` (v3) — единственный источник правды.
Запросы от UI: `vm.*`, `link.*`, `capture.*`, `console.input`, `diagnostic.run`, `attack.run`, `topology.*`, `image.import`.
События в UI: `vm.status`, `console.data`, `topology.event`, `capture.ready`, `diagnostic.result`, `attack.progress`.

## 7. Definition of Done

- [ ] `npm run typecheck` проходит (strict, без `as any`)
- [ ] VM реально стартует из шаблона FRR и отвечает в консоли
- [ ] QMP pause/resume работают (консоль замирает/оживает)
- [ ] Линк: ping между двумя VM проходит, set_link false — падает
- [ ] .pcap открывается в Wireshark без ошибок
- [ ] Код полностью сдан — все файлы выведены в ответе текстом

## 8. Как сдавать работу (ВАЖНО)

**У тебя НЕТ доступа к GitHub. Ты НЕ можешь выполнять git push / commit / создавать PR.
Не пытайся — это невозможно для AI без специальных инструментов.**

1. Пиши код ПОЛНОСТЬЮ в ответе — каждый файл целиком
2. Первая строка каждого файла: `// packages/orchestrator/src/...`
3. Без ссылок на внешние файлы — только текст в ответе
4. В конце: список всех созданных/изменённых файлов
5. Chief (Kimi №1) или пользователь внесёт код в репозиторий

## 9. Предложи улучшения (ОБЯЗАТЕЛЬНО)

Подумай и напиши минимум 3 идеи улучшения orchestrator с обоснованием. Это часть работы.

Направления:
- Snapshot-режим QEMU для мгновенного старта лабы (savevm/loadvm)
- Watchdog упавшей VM, очередь IPC-команд при перегрузке
- Запись консольных сессий в файл для replay студентом
- Эмуляция условий линка: задержка/jitter/loss через tc на Linux-мосте

## 10. Связь с командой

- Chief (Kimi №1): contracts, архитектура, интеграция кода
- sub-A (Kimi №2): client-ui — потребитель твоего IPC
- Пользователь (luckyneon21): владелец репозитория

*Начинай работу немедленно. Вопросы — в процессе, НЕ жди ответа перед стартом.*
