const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('connectorDesktop', {
  call: (operation, args) => ipcRenderer.invoke('connector:call', operation, args),
  input: (id, data) => ipcRenderer.send('connector:input', id, data),
  resize: (id, cols, rows) => ipcRenderer.send('connector:resize', id, cols, rows),
  transfers: callback => ipcRenderer.on('connector:transfers', (_event, list) => callback(list)),
  terminal: callback => ipcRenderer.on('connector:terminal', (_event, frame) => callback(frame)),
})
