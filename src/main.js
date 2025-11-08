const { app, BrowserWindow, ipcMain, Menu, dialog, shell } = require('electron');
const path = require('path');

// In headless/test export runs, disable GPU to avoid noisy Chromium GPU errors
if (process.env.E2E_EXPORT_TEST) {
  try { app.disableHardwareAcceleration(); } catch (_) {}
}

function createWindow() {
  const win = new BrowserWindow({
    width: 900,
    height: 600,
    title: 'NestSVG',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  const filePath = path.join(__dirname, 'index.html');
  const testHash = process.env.E2E_EXPORT_TEST ? '#test-export' : '';
  win.loadFile(filePath, { hash: testHash });

  // Open devtools in development
  if (process.env.NODE_ENV === 'development') {
    win.webContents.openDevTools();
  }

  return win; // IMPORTANT: return the window so callers have a reference
}

app.whenReady().then(() => {
  const mainWindow = createWindow();
  createAppMenu(mainWindow);

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', function () {
  if (process.platform !== 'darwin') app.quit();
});

// Example IPC handler
ipcMain.handle('ping', async () => {
  return 'pong';
});

// Receive canvas settings from renderer
let currentCanvasSettings = null;
let lastSavePath = null; // track last path for Save vs Save As
ipcMain.handle('set-canvas', async (event, settings) => {
  // Basic validation on main side too
  if (!settings || typeof settings.width !== 'number' || typeof settings.height !== 'number' || !settings.units) {
    throw new Error('Invalid canvas settings');
  }
  currentCanvasSettings = settings;
  console.log('Canvas settings set:', settings);
  return { ok: true, settings };
});

// Build a native application menu with File / Edit / View / Window / Help
function createAppMenu(mainWindow) {
  const isMac = process.platform === 'darwin';

  // Helper to safely get a window even if the original reference is undefined
  function getTargetWindow() {
    if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
    const all = BrowserWindow.getAllWindows();
    return all.length ? all[0] : null;
  }

  async function triggerSaveAs(target) {
    const { canceled, filePath } = await dialog.showSaveDialog(target, {
      title: 'Save As',
      filters: [ { name: 'SVG', extensions: ['svg'] } ],
      defaultPath: 'drawing.svg'
    });
    if (!canceled && filePath) {
      lastSavePath = filePath;
      target.webContents.send('request-svg', { path: filePath, isSaveAs: true });
    }
  }

  const template = [
    // App menu (macOS)
    ...(isMac ? [{
      label: 'NestSVG',
      submenu: [
        { label: 'About NestSVG', click: () => { const target = getTargetWindow(); if (target) target.webContents.send('open-about', { version: app.getVersion() }); } },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideothers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    }] : []),

    // File menu
    {
      label: 'File',
      submenu: [
        {
          label: 'Open...',
          accelerator: 'CmdOrCtrl+O',
          click: async () => {
            const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
              properties: ['openFile']
            });
            if (!canceled && filePaths && filePaths[0]) {
              // For now just reveal the file in the OS file manager
              shell.showItemInFolder(filePaths[0]);
            }
          }
        },
        {
          label: 'Import SVG...',
          accelerator: 'CmdOrCtrl+I',
          click: async () => {
            const target = getTargetWindow();
            if (!target) return;
            const { canceled, filePaths } = await dialog.showOpenDialog(target, {
              properties: ['openFile'],
              filters: [ { name: 'SVG', extensions: ['svg'] } ]
            });
            if (canceled || !filePaths || !filePaths[0]) return;
            const fs = require('fs');
            try {
              const svgContent = fs.readFileSync(filePaths[0], 'utf8');
              target.webContents.send('import-svg', { svg: svgContent });
            } catch (err) {
              dialog.showMessageBox(target, { type: 'error', message: 'Failed to read SVG: ' + err.message });
            }
          }
        },
        {
          label: 'Save',
          accelerator: 'CmdOrCtrl+S',
          click: async () => {
            const target = getTargetWindow();
            if (!target) return;
            // If we have a previous path, just request export using it; else fall back to Save As flow.
            if (!lastSavePath) {
              await triggerSaveAs(target);
            } else {
              target.webContents.send('request-svg', { path: lastSavePath, isSaveAs: false });
            }
          }
        },
        {
          label: 'Save As...',
          accelerator: 'Shift+CmdOrCtrl+S',
          click: async () => {
            const target = getTargetWindow();
            if (!target) return;
            await triggerSaveAs(target);
          }
        },
        {
          type: 'separator'
        },
        isMac ? { role: 'close' } : { role: 'quit' }
      ]
    },

    // Edit menu (use standard roles)
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        ...(isMac ? [
          { role: 'pasteAndMatchStyle' },
          { role: 'selectAll' }
        ] : [
          { role: 'delete' },
          { type: 'separator' },
          { role: 'selectAll' }
        ]),
        { type: 'separator' },
        {
          label: 'Group',
          accelerator: 'CmdOrCtrl+G',
          click: () => {
            const target = getTargetWindow();
            if (!target) return;
            target.webContents.send('group-shapes');
          }
        },
        {
          label: 'Ungroup',
          accelerator: 'Shift+CmdOrCtrl+G',
          click: () => {
            const target = getTargetWindow();
            if (!target) return;
            target.webContents.send('ungroup-shapes');
          }
        }
      ]
    },

    // View menu
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { type: 'separator' },
        {
          label: 'Arrange Shapes...',
          click: () => {
            const target = getTargetWindow();
            if (!target) return;
            target.webContents.send('open-arrange-dialog');
          }
        }
      ]
    },

    // Window menu
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        ...(isMac ? [
          { type: 'separator' },
          { role: 'front' }
        ] : [
          { role: 'close' }
        ])
      ]
    },

    // Help menu
    {
      label: 'Help',
      submenu: [
        { label: 'Help / Shortcuts', click: () => { const target = getTargetWindow(); if (target) target.webContents.send('open-help'); } },
        { type: 'separator' },
        { label: 'About NestSVG', click: () => { const target = getTargetWindow(); if (target) target.webContents.send('open-about', { version: app.getVersion() }); } }
      ]
    }
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

// IPC to write SVG to disk
ipcMain.handle('write-svg-file', async (_event, { svg, path: filePath }) => {
  const fs = require('fs');
  if (!filePath || !svg) throw new Error('Missing file path or SVG content');
  await fs.promises.writeFile(filePath, svg, 'utf8');
  lastSavePath = filePath;
  return { ok: true, path: filePath };
});

// E2E export test result listener
ipcMain.on('e2e-export-result', async (_event, { svg }) => {
  try {
    const fs = require('fs');
    const outDir = path.join(__dirname, '..', 'dist');
    if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
    const outFile = path.join(outDir, 'e2e-export.svg');
    await fs.promises.writeFile(outFile, svg, 'utf8');
    console.log('E2E export written:', outFile, 'length=', svg.length);
  } catch (err) {
    console.error('E2E export write failed:', err);
  } finally {
    app.quit();
  }
});
