/**
 * Lançador da versão instalada. Corre com o Node incluído (JurisIndex.exe) e sem janela:
 *   launcher.js open   → arranca a aplicação (se ainda não estiver) e abre o browser
 *   launcher.js stop   → fecha a aplicação
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.JURIS_PORT || 38417);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA = process.env.JURIS_DATA || path.join(process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || '.', 'AppData', 'Local'), 'JurisIndex');
const LOG = path.join(DATA, 'logs', 'launcher.log');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const log = (m) => {
  try { fs.mkdirSync(path.dirname(LOG), { recursive: true }); fs.appendFileSync(LOG, `${new Date().toISOString()} ${m}\n`); } catch { /* sem registo */ }
};
const ping = async () => {
  try { return (await fetch(BASE + '/api/ping', { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; }
};
// como o lançador não tem janela, os erros são mostrados numa caixa de mensagem
const box = (text) => spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command',
  `Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show('${text.replace(/'/g, "''")}', 'JurisIndex')`],
{ windowsHide: true, stdio: 'ignore', detached: true }).unref();

async function open() {
  if (!(await ping())) {
    const child = spawn(process.execPath, [path.join(here, 'src', 'server.js')], {
      detached: true, stdio: 'ignore', windowsHide: true, cwd: here,
      env: { ...process.env, JURIS_DATA: DATA, JURIS_INSTALLED: '1', JURIS_AUTOEXIT: '1', PORT: String(PORT), HOST: '127.0.0.1' },
    });
    child.unref();
    let ok = false;
    for (let i = 0; i < 60 && !ok; i++) { await sleep(500); ok = await ping(); }
    if (!ok) {
      log('O servidor não arrancou.');
      box(`Não foi possível iniciar o JurisIndex.\n\nSe o problema continuar, envie o ficheiro de registo a quem o apoia:\n${path.join(DATA, 'logs')}`);
      process.exit(1);
    }
  }
  if (process.env.JURIS_NO_BROWSER !== '1') spawn('cmd.exe', ['/c', 'start', '', BASE], { windowsHide: true, detached: true, stdio: 'ignore' }).unref();
}

async function stop() {
  if (!(await ping())) return;
  try { await fetch(BASE + '/api/shutdown', { method: 'POST', signal: AbortSignal.timeout(3000) }); } catch { /* pode fechar antes de responder */ }
  for (let i = 0; i < 30; i++) { await sleep(300); if (!(await ping())) return; }
  log('A aplicação não fechou a tempo.');
  box('O JurisIndex não fechou. Tente novamente dentro de instantes.');
}

const cmd = process.argv[2] || 'open';
(cmd === 'stop' ? stop() : open()).catch((e) => { log(String(e.stack || e)); process.exit(1); });
