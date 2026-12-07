# Multiplayer — архивированный концепт (v2)

> Статус: **убран из MVP v3** (десктопное приложение без сервера).
> Сохранено для возможного будущего облачного режима.

## Суть концепта

Несколько пользователей в одной топологии, роли, claim устройств.

### Типы (из contracts v2, архив)

```ts
type PlayerRole = "admin" | "operator" | "viewer";

interface SnapshotPlayer {
  id: string;
  name: string;
  color: string;
  role: PlayerRole;
  claimedDevices: string[];
}
```

### Action (архив)
- `player.join / player.leave` — вход/выход из сессии
- `device.claim / device.release` — взять/отпустить устройство

### Почему убран из v3 MVP
- Десктопное приложение: один пользователь, нет сервера.
- Multiplayer потребует облачный relay + синхронизацию состояния VM — отдельный большой проект.

### Как вернуть (будущий v4)
- Облачный relay-сервер: WebSocket-сессии, одна топология = одна сессия.
- Orchestrator публикует события VM; клиенты подписываются.
- Роли и claim — концепт выше переиспользуется без изменений.
