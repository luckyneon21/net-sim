// packages/client-ui/src/main.tsx
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@xterm/xterm/css/xterm.css";
import "./styles.css";
import { App } from "./App";
import { store } from "./store";

void store.init();

const el = document.getElementById("root");
if (!el) throw new Error("нет #root");
createRoot(el).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
