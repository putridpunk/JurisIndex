import { test } from 'node:test';
import assert from 'node:assert/strict';
import { easter, holidays, countDeadline, isFerias, weekdayName } from '../src/prazos.js';
import { compareTexts } from '../src/diff.js';
import { officialLinks, celexOf } from '../public/official.js';
import { compareVersions, checkUpdate } from '../src/update.js';
import { localUrl, documentText, buildPrompt } from '../src/ai.js';
import { findCourt, findRelator } from '../src/legal.js';
import { emlAttachments } from '../src/textconv.js';

test('prazos: Páscoa, feriados móveis e férias judiciais', () => {
  assert.equal(new Date(easter(2026)).toISOString().slice(0, 10), '2026-04-05');
  assert.equal(new Date(easter(2024)).toISOString().slice(0, 10), '2024-03-31');
  const h = holidays(2026);
  assert.equal(h.get('2026-04-03'), 'Sexta-feira Santa');
  assert.equal(h.get('2026-06-04'), 'Corpo de Deus');
  assert.equal(h.get('2026-10-05'), 'Implantação da República');
  assert.ok(isFerias('2026-08-15') && isFerias('2026-12-25') && isFerias('2026-01-02') && isFerias('2026-04-02'));
  assert.ok(!isFerias('2026-09-01') && !isFerias('2026-05-10'));
  assert.equal(weekdayName('2026-03-02'), 'segunda-feira');
});

test('prazos: contagem em dias corridos, úteis, com férias e passagem ao dia útil seguinte', () => {
  // 10 dias corridos a partir de 2026-03-02 terminam a 12 (quinta-feira)
  assert.equal(countDeadline('2026-03-02', 10).date, '2026-03-12');
  // termina num sábado → passa para segunda-feira
  const r = countDeadline('2026-03-02', 5 + 0); // 7 de março é sábado
  assert.equal(r.date, '2026-03-09');
  assert.ok(r.notes.some((n) => /dia útil seguinte/.test(n)));
  // 30 dias úteis a partir de 2026-03-02, com a Sexta-feira Santa pelo meio
  assert.equal(countDeadline('2026-03-02', 30, { business: true }).date, '2026-04-14');
  // suspensão nas férias judiciais de verão
  assert.equal(countDeadline('2026-07-10', 30, { ferias: true }).date, '2026-09-25');
  // prazos de seis meses ou mais não se suspendem
  const longo = countDeadline('2026-07-10', 180, { ferias: true });
  assert.ok(longo.notes.some((n) => /seis meses/.test(n)));
  assert.throws(() => countDeadline('2026-13-40', 5), /data/);
  assert.throws(() => countDeadline('2026-03-02', -1), /dias/);
});

test('comparação: parágrafos iguais, alterados, acrescentados e removidos', () => {
  const a = 'Cláusula 1. O arrendamento destina-se a habitação.\nCláusula 2. A renda mensal é de 500 euros.\nCláusula 3. O prazo é de 5 anos.';
  const b = 'Cláusula 1. O arrendamento destina-se a habitação.\nCláusula 2. A renda mensal é de 650 euros.\nCláusula 4. O senhorio pode denunciar o contrato.';
  const { ops, stats } = compareTexts(a, b);
  assert.equal(stats.same, 1);
  assert.equal(stats.mod, 1, 'a cláusula 2 foi alterada');
  assert.ok(stats.ins >= 1 && stats.del >= 1);
  const mod = ops.find((o) => o.type === 'mod');
  assert.ok(mod.words.some((w) => w.t === 'del' && w.v.includes('500')) && mod.words.some((w) => w.t === 'ins' && w.v.includes('650')));
  assert.equal(compareTexts('igual\nigual dois', 'igual\nigual dois').stats.same, 2);
});

test('ligações oficiais: EUR-Lex (CELEX) para a UE e pesquisa para diplomas nacionais', () => {
  assert.equal(celexOf('regulamento:679:2016'), '32016R0679');
  assert.equal(celexOf('diretiva:46:1995'), '31995L0046');
  assert.equal(celexOf('lei:58:2019'), '');
  assert.match(officialLinks({ type: 'diploma', key: 'regulamento:679:2016', label: 'RGPD' })[0].url, /CELEX:32016R0679/);
  const pt = officialLinks({ type: 'diploma', key: 'decreto-lei:47344:1966', label: 'Decreto-Lei n.º 47344/1966' })[0];
  assert.match(decodeURIComponent(pt.url), /47344\/1966.*diariodarepublica\.pt/);
});

test('atualizações: comparação de versões e leitura da resposta do GitHub', async () => {
  assert.ok(compareVersions('1.2.0', '1.1.9') > 0 && compareVersions('v2.0', '1.9.9') > 0 && compareVersions('1.1.0', '1.1.0') === 0 && compareVersions('1.0.9', '1.1.0') < 0);
  const ok = async () => ({ ok: true, status: 200, json: async () => ({ tag_name: 'v1.2.0', html_url: 'https://github.com/x/y/releases/v1.2.0', body: 'Novidades', assets: [{ name: 'JurisIndex-Setup-1.2.0.exe', browser_download_url: 'https://x/y.exe' }] }) });
  const r = await checkUpdate('1.1.0', ok);
  assert.deepEqual([r.newer, r.latest, r.installerUrl], [true, '1.2.0', 'https://x/y.exe']);
  assert.equal((await checkUpdate('1.2.0', ok)).newer, false);
  assert.equal((await checkUpdate('1.0.0', async () => ({ ok: false, status: 404 }))).latest, null);
  await assert.rejects(() => checkUpdate('1.0.0', async () => { throw new Error('rede'); }), /ligação à internet/);
});

test('assistente: só aceita endereços locais; limita o texto e marca as páginas', () => {
  assert.equal(localUrl('http://127.0.0.1:11434/qualquer/coisa'), 'http://127.0.0.1:11434');
  assert.equal(localUrl('http://localhost:8080'), 'http://localhost:8080');
  for (const u of ['http://example.com', 'https://192.168.1.5:11434', 'ftp://127.0.0.1', 'não é url']) assert.throws(() => localUrl(u), /neste computador|inválido/);
  const t = documentText(['A'.repeat(30000), 'B'.repeat(30000)], true);
  assert.ok(t.truncated && t.text.length < 26000 && t.text.includes('[Página 1]'));
  assert.match(buildPrompt({ title: 'T', author: 'A', nature: 'Parecer' }, 'texto', 'pergunta', 'Qual o prazo?'), /Pergunta: Qual o prazo\?/);
});

test('tribunal e relator reconhecidos no início de acórdãos', () => {
  assert.equal(findCourt('ACÓRDÃO\nTribunal da Relação de GUIMARÃES\nProc. 1/20'), 'Tribunal da Relação de Guimarães');
  assert.equal(findCourt('Tribunal Judicial da Comarca de Lisboa Norte, Juízo Central'), 'Tribunal Judicial da Comarca de Lisboa Norte');
  assert.equal(findCourt('Texto sem tribunal nenhum'), '');
  assert.equal(findRelator('Relatora: Desembargadora Ana Maria Costa, Juíza'), 'Ana Maria Costa');
});

test('anexos de e-mail: lê ficheiros em base64 e ignora o corpo', () => {
  const eml = ['Fr' + 'om: a@b.pt', 'Subject: Anexo', 'Content-Type: multipart/mixed; boundary="X"', '', '--X', 'Content-Type: text/plain', '', 'Segue em anexo.', '--X',
    'Content-Type: application/pdf; name="peça.pdf"', 'Content-Disposition: attachment; filename="peça.pdf"', 'Content-Transfer-Encoding: base64', '', Buffer.from('%PDF-1.4 teste').toString('base64'), '--X--', ''].join('\r\n');
  const a = emlAttachments(eml);
  assert.equal(a.length, 1);
  assert.equal(a[0].name, 'peça.pdf');
  assert.equal(a[0].buffer.toString(), '%PDF-1.4 teste');
});

test('ligações oficiais: o processo abre a base do tribunal certo (DGSI) e a pesquisa continua disponível', async () => {
  const { courtBase } = await import('../public/official.js');
  const r = { type: 'processo', key: 'p1', label: 'Processo n.º 123/19.4T8LSB.L1-2' };
  const l = officialLinks(r, { tribunal: 'Tribunal da Relação de Lisboa' });
  assert.equal(l.length, 2);
  assert.equal(l[0].url, 'https://www.dgsi.pt/jtrl.nsf?OpenDatabase');
  assert.match(l[0].label, /123\/19\.4T8LSB\.L1-2/);
  assert.match(l[1].url, /site%3Adgsi\.pt/);
  assert.equal(officialLinks(r).length, 1, 'sem tribunal só há a pesquisa');
  assert.equal(courtBase('Supremo Tribunal de Justiça').url, 'https://www.dgsi.pt/jstj.nsf?OpenDatabase');
  assert.equal(courtBase('Tribunal da Relação de Guimarães').url, 'https://www.dgsi.pt/jtrg.nsf?OpenDatabase');
  assert.equal(courtBase('Tribunal Central Administrativo Norte').url, 'https://www.dgsi.pt/jtcn.nsf?OpenDatabase');
  assert.match(courtBase('Tribunal Constitucional').url, /tribunalconstitucional\.pt/);
  assert.equal(courtBase('Tribunal Judicial da Comarca de Faro'), null);
});
