const { contextBridge, ipcRenderer } = require('electron');

const RECIBIR = ['copiar:mostrar'];
const ENVIAR = ['copiar:copiar', 'copiar:cerrar'];

contextBridge.exposeInMainWorld('puenteCopiar', {
  on(canal, fn) {
    if (RECIBIR.includes(canal)) ipcRenderer.on(canal, (_e, ...args) => fn(...args));
  },
  enviar(canal, ...args) {
    if (ENVIAR.includes(canal)) ipcRenderer.send(canal, ...args);
  },
});
