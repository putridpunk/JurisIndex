/**
 * JurisIndex como aplicação própria: janela do Electron (sem navegador) que mostra a interface servida localmente.
 *   JurisIndex.exe app            → abre a janela (arranca o servidor se ainda não estiver)
 *   JurisIndex.exe app --stop     → fecha a aplicação que estiver aberta
 * O servidor corre num processo à parte (o próprio runtime, em modo Node) e fecha-se com a janela.
 */
const { app, BrowserWindow, Menu, dialog, shell, session, screen } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const here = __dirname;
const PORT = Number(process.env.JURIS_PORT || 38417);
const BASE = `http://127.0.0.1:${PORT}`;
const INSTALLED = !process.execPath.toLowerCase().includes('node_modules'); // em desenvolvimento corre a partir do pacote do Electron
const HEADLESS = process.env.JURIS_SEM_JANELA === '1'; // só para os testes: servidor sem janela
const DATA = process.env.JURIS_DATA || (INSTALLED ? path.join(process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || '.', 'AppData', 'Local'), 'JurisIndex') : '');
const LOG = path.join(DATA || here, 'logs', 'janela.log');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const log = (m) => {
  try { fs.mkdirSync(path.dirname(LOG), { recursive: true }); fs.appendFileSync(LOG, `${new Date().toISOString()} ${m}\n`); } catch { /* sem registo */ }
};
const ping = async () => {
  try { return (await fetch(BASE + '/api/ping', { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; }
};
const stopServer = async () => {
  try { await fetch(BASE + '/api/shutdown', { method: 'POST', signal: AbortSignal.timeout(3000) }); } catch { /* pode fechar antes de responder */ }
};

let server = null;
let win = null;
let quitting = false;

function startServer() {
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', PORT: String(PORT), HOST: '127.0.0.1' };
  if (DATA) env.JURIS_DATA = DATA;
  if (INSTALLED) env.JURIS_INSTALLED = '1';
  if (HEADLESS) env.JURIS_AUTOEXIT = '1';
  server = spawn(process.execPath, [path.join(here, 'src', 'server.js')], { cwd: here, env, stdio: 'ignore', windowsHide: true });
  server.on('exit', (code) => { log(`Servidor terminou (${code}).`); server = null; if (!quitting) app.quit(); });
  server.on('error', (e) => log('Servidor: ' + e.message));
}

function iconPath() {
  for (const p of [path.join(path.dirname(process.execPath), 'JurisIndex.ico'), path.join(here, 'build', 'JurisIndex.ico')]) if (fs.existsSync(p)) return p;
  return undefined;
}

// sem barra de menus (como o Discord ou o Spotify): os atalhos de uso corrente continuam a funcionar
function shortcuts(contents) {
  contents.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown') return;
    const ctrl = i.control || i.meta;
    const k = i.key;
    const zoom = (d) => contents.setZoomLevel(d === 0 ? 0 : Math.max(-3, Math.min(5, contents.getZoomLevel() + d)));
    if (ctrl && (k === '+' || k === '=')) { zoom(0.5); e.preventDefault(); }
    else if (ctrl && (k === '-' || k === '_')) { zoom(-0.5); e.preventDefault(); }
    else if (ctrl && k === '0') { zoom(0); e.preventDefault(); }
    else if (k === 'F5' || (ctrl && k.toLowerCase() === 'r')) { contents.reload(); e.preventDefault(); }
    else if (k === 'F11') { const w = BrowserWindow.fromWebContents(contents); w?.setFullScreen(!w.isFullScreen()); e.preventDefault(); }
    else if (ctrl && k.toLowerCase() === 'q') { app.quit(); e.preventDefault(); }
  });
}

// links dentro da aplicação abrem numa janela própria; ligações externas abrem no navegador do utilizador
function guard(contents) {
  shortcuts(contents);
  contents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(BASE + '/')) return { action: 'allow', overrideBrowserWindowOptions: { icon: iconPath(), autoHideMenuBar: true, width: 1100, height: 800 } };
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (e, url) => {
    if (url.startsWith(BASE + '/') || url === BASE) return;
    e.preventDefault();
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
  });
}

async function createWindow() {
  const wa = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    width: Math.min(1280, wa.width), height: Math.min(860, wa.height), minWidth: 900, minHeight: 600, title: 'JurisIndex', icon: iconPath(), backgroundColor: '#ffffff', show: false,
    webPreferences: { backgroundThrottling: false, contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.once('ready-to-show', () => win.show());
  // ao fechar a janela principal, pergunta se há leituras de OCR por acabar (retomam quando a aplicação voltar a abrir)
  win.on('close', async (e) => {
    if (quitting) return;
    e.preventDefault();
    let busy = 0;
    try { busy = (await (await fetch(BASE + '/api/diagnostics', { signal: AbortSignal.timeout(1500) })).json()).ocrQueue || 0; } catch { /* segue */ }
    if (busy > 0) {
      const r = await dialog.showMessageBox(win, {
        type: 'question', buttons: ['Fechar mesmo assim', 'Continuar aberto'], defaultId: 1, cancelId: 1, title: 'JurisIndex',
        message: 'Ainda há documentos a ser lidos por OCR.', detail: 'Se fechar agora, a leitura pára e retoma quando voltar a abrir o JurisIndex.',
      });
      if (r.response === 1) return;
    }
    app.quit();
  });
  win.on('closed', () => { win = null; });
  guard(win.webContents);
  app.on('web-contents-created', (_e, c) => { if (c !== win?.webContents) guard(c); });
  await win.loadURL(BASE);
}

async function main() {
  if (process.argv.includes('--stop')) {
    await stopServer();
    for (let i = 0; i < 30 && await ping(); i++) await sleep(300);
    return app.exit(0);
  }
  if (!app.requestSingleInstanceLock()) return app.exit(0); // já aberta: a janela existente é trazida para a frente
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.setAppUserModelId('JurisIndex');
  // sem pedidos de permissões (câmara, localização, notificações…): a aplicação não precisa de nenhuma
  session.defaultSession.setPermissionRequestHandler((_c, _p, cb) => cb(false));
  Menu.setApplicationMenu(null);

  if (!(await ping())) {
    startServer();
    let ok = false;
    for (let i = 0; i < 60 && !ok; i++) { await sleep(500); ok = await ping(); }
    if (!ok) {
      log('O servidor não arrancou.');
      dialog.showErrorBox('JurisIndex', `Não foi possível iniciar o JurisIndex.\n\nSe o problema continuar, envie o ficheiro de registo a quem o apoia:\n${path.join(DATA || here, 'logs')}`);
      return app.exit(1);
    }
  }
  if (HEADLESS) return; // modo de teste: só o servidor
  await createWindow();
}

app.on('before-quit', () => { quitting = true; });
app.on('will-quit', (e) => {
  if (!server && !HEADLESS) return;
  e.preventDefault();
  stopServer().finally(() => { try { server?.kill(); } catch { /* já fechou */ } server = null; app.exit(0); });
});
app.on('window-all-closed', () => { if (!HEADLESS) app.quit(); });
app.whenReady().then(main).catch((e) => { log(String(e.stack || e)); app.exit(1); });
