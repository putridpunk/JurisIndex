import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.JURIS_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'juris-em-'));
const DATA = process.env.JURIS_DATA;
const { app } = await import('../src/server.js');
const { closePools } = await import('../src/pool.js');
let server, base;
before(() => new Promise((r) => { server = app.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
after(async () => {
  server.close(); server.closeAllConnections?.(); await closePools();
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch { /* Windows pode manter a base de dados aberta */ }
});

const CRLF = String.fromCharCode(13, 10);
const eml = ({ subject, date, body, attach }) => [
  'Fr' + 'om: Ana Costa <ana@exemplo.pt>', 'To: rui@exemplo.pt', `Subject: ${subject}`, `Date: ${date}`, 'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary="B"', '', '--B', 'Content-Type: text/plain; charset=utf-8', '', body,
  ...(attach ? ['--B', `Content-Type: text/plain; name="${attach.name}"`, `Content-Disposition: attachment; filename="${attach.name}"`, 'Content-Transfer-Encoding: base64', '', Buffer.from(attach.text).toString('base64')] : []),
  '--B--', ''].join(CRLF);

async function importMany(files) {
  const f = new FormData();
  for (const [name, text] of files) { f.append('files', new Blob([Buffer.from(text, 'utf8')]), name); f.append('paths', 'Caixa de entrada/' + name); }
  const r = await fetch(base + '/api/import', { method: 'POST', body: f });
  return r.json();
}
const search = async (qs) => (await (await fetch(base + '/api/search?' + new URLSearchParams(qs))).json()).results;

test('importação em massa de e-mails: usa a data do e-mail, a natureza e traz os anexos', async () => {
  const out = await importMany([
    ['contrato.eml', eml({ subject: 'Contrato de arrendamento', date: 'Mon, 05 Feb 2024 10:30:00 +0000', body: 'Segue o contrato. Lisboa, 1 de janeiro de 2020.', attach: { name: 'minuta.txt', text: 'Cláusula 1. O arrendatário paga a renda mensal.' } })],
    ['aviso.eml', eml({ subject: 'Aviso de prazo', date: 'Wed, 20 Mar 2024 09:00:00 +0000', body: 'O prazo termina em breve.' })],
  ]);
  assert.deepEqual(out.map((x) => x.status), ['imported', 'imported']);
  assert.equal(out[0].attachments, 1);

  const docs = await search({ pageSize: '50' });
  assert.equal(docs.length, 3, 'dois e-mails e um anexo');
  const byTitle = Object.fromEntries(docs.map((d) => [d.title, d]));
  const mail = byTitle['Contrato de arrendamento'];
  assert.equal(mail.date, '2024-02-05', 'a data do e-mail prevalece sobre a data escrita no texto');
  assert.equal(mail.nature, 'E-mail');
  assert.equal(mail.author, 'Ana Costa');
  assert.equal(byTitle['Aviso de prazo'].date, '2024-03-20');

  const att = docs.find((d) => !byTitle[d.title].nature?.includes('E-mail') && d.id !== mail.id && d.title !== 'Aviso de prazo');
  const full = await (await fetch(base + `/api/documents/${att.id}`)).json();
  assert.equal(full.date, '2024-02-05', 'o anexo herda a data do e-mail');
  assert.match(full.source, /Anexo do e-mail «Contrato de arrendamento»/);
  assert.ok(full.tags.includes('anexo'));
});

test('e-mails duplicados na importação em massa são ignorados', async () => {
  const again = await importMany([['aviso-copia.eml', eml({ subject: 'Aviso de prazo', date: 'Wed, 20 Mar 2024 09:00:00 +0000', body: 'O prazo termina em breve.' })]]);
  assert.equal(again[0].status, 'duplicate');
});
