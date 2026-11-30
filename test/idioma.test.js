import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

test('todo o texto visível está em português de Portugal (sem inglês nem brasileirismos)', () => {
  const r = spawnSync(process.execPath, ['scripts/verificar-idioma.mjs'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout);
});

test('o tutorial e a ajuda existem, em português, e a interface declara pt-PT', () => {
  assert.match(fs.readFileSync('public/index.html', 'utf8'), /<html lang="pt-PT">/);
  const t = fs.readFileSync('public/tutorial.js', 'utf8');
  assert.ok(t.includes('Já sei como a app funciona'), 'botão para saltar o tutorial');
  assert.ok((t.match(/title: '/g) || []).length >= 10, 'o tutorial tem vários passos');
  assert.match(fs.readFileSync('public/views/help.js', 'utf8'), /Ver o tutorial/);
});
