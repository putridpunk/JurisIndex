/**
 * Lembrete de prazos, para correr fora da aplicação (tarefa agendada do Windows, uma vez por dia).
 * Só lê a base de dados e mostra uma notificação; não altera nada.
 * Uso: JurisIndex.exe app\src\remind.js
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const DATA = process.env.JURIS_DATA || path.join(process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || '.', 'AppData', 'Local'), 'JurisIndex');

const todayLocal = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** Prazos por cumprir que já terminaram ou que estão dentro da janela de aviso. */
export function dueDeadlines(dbFile = path.join(DATA, 'jurisindex.db'), today = todayLocal()) {
  if (!fs.existsSync(dbFile)) return [];
  const db = new DatabaseSync(dbFile, { readOnly: true });
  try {
    return db.prepare(`SELECT title, due_date FROM deadlines WHERE done = 0 AND date(due_date, '-' || remind_days || ' days') <= ? ORDER BY due_date LIMIT 20`).all(today)
      .map((r) => ({ title: r.title, date: r.due_date, overdue: r.due_date < today, today: r.due_date === today }));
  } finally { db.close(); }
}

export function message(list) {
  const first = list.slice(0, 3).map((d) => `${d.title} (${d.overdue ? 'terminou a ' : d.today ? 'termina hoje, ' : 'até '}${d.date.split('-').reverse().join('/')})`).join('; ');
  return { title: list.length === 1 ? 'JurisIndex: 1 prazo a precisar de atenção' : `JurisIndex: ${list.length} prazos a precisar de atenção`, text: first + (list.length > 3 ? '…' : '') };
}

/** Notificação do Windows (balão na área de notificações). O texto vai por variáveis de ambiente, nunca no comando. */
export function toast({ title, text }) {
  const script = `Add-Type -AssemblyName System.Windows.Forms; Add-Type -AssemblyName System.Drawing
$n = New-Object System.Windows.Forms.NotifyIcon; $n.Icon = [System.Drawing.SystemIcons]::Information; $n.Visible = $true
$n.BalloonTipTitle = $env:JX_TITLE; $n.BalloonTipText = $env:JX_TEXT; $n.ShowBalloonTip(15000); Start-Sleep -Seconds 16; $n.Dispose()`;
  return spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', script], {
    stdio: 'ignore', windowsHide: true, env: { ...process.env, JX_TITLE: title, JX_TEXT: text },
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const list = dueDeadlines();
  if (list.length) toast(message(list));
}
