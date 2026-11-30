import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './db.js';

const DIR = path.join(DATA_DIR, 'logs');
const FILE = path.join(DIR, 'jurisindex.log');
const MAX_BYTES = 2 * 1024 * 1024;
const ring = [];
let installed = false;
fs.mkdirSync(DIR, { recursive: true });

function rotate() {
  try {
    if (fs.statSync(FILE).size < MAX_BYTES) return;
    for (let i = 2; i >= 1; i--) if (fs.existsSync(`${FILE}.${i}`)) fs.renameSync(`${FILE}.${i}`, `${FILE}.${i + 1}`);
    fs.renameSync(FILE, `${FILE}.1`);
    fs.rmSync(`${FILE}.3`, { force: true });
  } catch { /* sem ficheiro ainda */ }
}

export function log(level, msg) {
  const entry = { at: new Date().toISOString(), level, msg: String(msg).slice(0, 2000) };
  ring.push(entry);
  if (ring.length > 300) ring.shift();
  try {
    rotate();
    fs.appendFileSync(FILE, `${entry.at} [${level}] ${entry.msg.replace(/\n/g, ' | ')}\n`);
  } catch { /* o registo nunca pode derrubar a aplicação */ }
}

export const recentLogs = (n = 100) => ring.slice(-n).reverse();
export const logFile = FILE;

/** Regista erros e avisos (também os que vão para a consola) e falhas inesperadas do processo. */
export function installLogging() {
  if (installed) return;
  installed = true;
  const fmt = (a) => a.map((x) => (x instanceof Error ? x.stack || x.message : typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
  for (const [name, level] of [['error', 'erro'], ['warn', 'aviso']]) {
    const orig = console[name].bind(console);
    console[name] = (...a) => { log(level, fmt(a)); orig(...a); };
  }
  process.on('unhandledRejection', (e) => log('erro', 'Promessa rejeitada: ' + fmt([e])));
  process.on('uncaughtException', (e) => { log('fatal', fmt([e])); process.exit(1); });
}
