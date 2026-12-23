// Mythrender - guscio desktop Electron minimo.
// Carica il contenuto locale (app/index.html), identico a quello distribuito
// via web/Android: il contenuto si aggiorna DA SOLO via rete (fetch di
// version.json + rollone.html più recenti, vedi rollone-desktop), questo
// guscio nativo serve solo a fornire un'app con nome/icona/finestra corretti,
// non gestisce lui stesso gli aggiornamenti dei contenuti.
const { app, BrowserWindow, shell, Menu } = require('electron');
const path = require('path');

const isMac = process.platform === 'darwin';

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 760,
    minHeight: 560,
    title: 'Mythrender',
    backgroundColor: '#14100b',
    icon: path.join(__dirname, 'icons', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  win.loadFile(path.join(__dirname, 'app', 'index.html'));

  // I link esterni (es. GitHub, Discord citati nell'app) si aprono nel
  // browser di sistema, mai in una nuova finestra Electron.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });
}

app.whenReady().then(() => {
  if (isMac) {
    // Menu minimo su macOS (serve per Cmd+Q, Cmd+C/V, ecc.) senza voci superflue.
    const template = [
      {
        label: app.name,
        submenu: [
          { role: 'about' },
          { type: 'separator' },
          { role: 'hide' },
          { role: 'hideOthers' },
          { role: 'unhide' },
          { type: 'separator' },
          { role: 'quit' }
        ]
      },
      {
        label: 'Modifica',
        submenu: [
          { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
          { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }
        ]
      },
      {
        label: 'Vista',
        submenu: [
          { role: 'reload' }, { role: 'forceReload' }, { type: 'separator' },
          { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' },
          { role: 'togglefullscreen' }
        ]
      },
      {
        label: 'Finestra',
        submenu: [{ role: 'minimize' }, { role: 'close' }]
      }
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  } else {
    Menu.setApplicationMenu(null);
  }

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (!isMac) app.quit();
});
