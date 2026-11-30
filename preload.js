const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  pickFile: (opts) => ipcRenderer.invoke('pick-file', opts),
  pickDirectory: (opts) => ipcRenderer.invoke('pick-directory', opts),
  validate: (payload) => ipcRenderer.invoke('validate', payload),
  validateBulk: (payload) => ipcRenderer.invoke('validate-bulk', payload)
});