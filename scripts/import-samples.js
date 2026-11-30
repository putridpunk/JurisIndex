// Importa os ficheiros de ./samples para um servidor em execução (uso: node scripts/import-samples.js [url])
import fs from 'node:fs';
const base = process.argv[2] || 'http://127.0.0.1:3000';
for (const name of fs.readdirSync('samples')) {
  const fd = new FormData();
  fd.append('files', new Blob([fs.readFileSync('samples/' + name)]), name);
  const [u] = await (await fetch(base + '/api/uploads', { method: 'POST', body: fd })).json();
  if (u.error) { console.log('✗', name, u.error); continue; }
  const r = await fetch(base + '/api/documents', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ uploadId: u.uploadId, ...u.suggestions }) });
  console.log(r.ok ? '✓' : '✗', name, r.status);
}
