// packages/client-ui/src/App.tsx
// Каркас: верх — тулбар, слева — палитра шаблонов, центр — canvas,
// справа — панель свойств/атак/диагностики/трека, снизу — консоли.

import { useUi } from "./store";
import { TopBar } from "./components/TopBar";
import { Palette } from "./components/Palette";
import { CanvasView } from "./components/CanvasView";
import { SidePanel } from "./components/SidePanel";
import { ConsolePane } from "./components/ConsolePane";

export function App() {
  const ui = useUi();
  return (
    <div className="app">
      <TopBar />
      <div className="app-body">
        <Palette />
        <main className="canvas-wrap">
          <CanvasView />
        </main>
        <SidePanel />
      </div>
      <ConsolePane />
      <footer className="statusbar">
        <span className={ui.connected ? "dot ok" : "dot warn"} />
        <span>{ui.statusLine}</span>
      </footer>
    </div>
  );
}
