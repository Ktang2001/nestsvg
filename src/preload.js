const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  ping: () => ipcRenderer.invoke('ping'),
  onImportSvg: (callback) => ipcRenderer.on('import-svg', (_e, payload) => callback(payload)),
  onRequestSvgExport: (callback) => ipcRenderer.on('request-svg', (_e, payload) => callback(payload)),
  onOpenArrangeDialog: (callback) => ipcRenderer.on('open-arrange-dialog', () => callback()),
  onGroupShapes: (callback) => ipcRenderer.on('group-shapes', () => callback()),
  onUngroupShapes: (callback) => ipcRenderer.on('ungroup-shapes', () => callback()),
  onOpenAbout: (callback) => ipcRenderer.on('open-about', (_e, payload) => callback(payload)),
  onOpenHelp: (callback) => ipcRenderer.on('open-help', () => callback())
});

// Expose a setCanvas API to the renderer to send canvas settings to main
contextBridge.exposeInMainWorld('canvasAPI', {
  setCanvas: (settings) => ipcRenderer.invoke('set-canvas', settings)
});

// File writing IPC (renderer invokes to write SVG to disk)
contextBridge.exposeInMainWorld('fileAPI', {
  writeSvgFile: (svg, path) => ipcRenderer.invoke('write-svg-file', { svg, path })
});

// Arrangement IPC
contextBridge.exposeInMainWorld('arrangeAPI', {
  applyArrangement: (payload) => ipcRenderer.send('apply-arrangement', payload)
});

// Test bridge for automated export
contextBridge.exposeInMainWorld('testAPI', {
  sendExportResult: (svg) => ipcRenderer.send('e2e-export-result', { svg })
});
