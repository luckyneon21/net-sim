// packages/app-electron/src/preload.cjs
// Preload (CommonJS — sandbox-совместимо). Выставляет window.netsim,
// контракт см. в packages/client-ui/src/transport.ts.

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("netsim", {
  request: (req) => ipcRenderer.invoke("netsim:req", req),

  onEvent: (cb) => {
    const listener = (_e, ev) => cb(ev);
    ipcRenderer.on("netsim:event", listener);
    return () => {
      ipcRenderer.removeListener("netsim:event", listener);
    };
  },
});
