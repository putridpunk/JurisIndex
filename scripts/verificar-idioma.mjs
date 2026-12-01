// Verifica se o texto visível (literais, comentários e documentação) está em português de Portugal.
// Procura palavras inglesas de ligação e termos típicos do português do Brasil. Uso: node scripts/verificar-idioma.mjs
import fs from 'node:fs';
import path from 'node:path';

const ROOTS = ['public', 'src', 'installer', 'scripts', 'test', 'README.md', '.github'];
const EXT = new Set(['.js', '.mjs', '.html', '.css', '.md', '.iss', '.ps1', '.vbs', '.yml']);
const SKIP_DIRS = new Set(['fonts', 'node_modules']);

// palavras inglesas que não existem em português (só palavras de ligação e verbos, para evitar falsos positivos em identificadores)
const EN = /\b(the|and|with|from|this|that|which|your|please|failed|loading|cancel|delete|settings|invalid|unknown|warning|success|click|retry|should|would|could|does|cannot|not found|error|message|user|users|folder|library)\b/i;
// termos do português do Brasil e o equivalente europeu
const BR = [[/\busu[aá]rios?\b/i, 'utilizador'], [/\bbaixar\b/i, 'descarregar'], [/\btela\b/i, 'ecrã'], [/\bsalvar\b/i, 'guardar'], [/\bdeletar\b/i, 'eliminar'],
  [/\bplanilha\b/i, 'folha de cálculo'], [/\bsenha\b/i, 'palavra-passe'], [/\baplicativo\b/i, 'aplicação'], [/\bcompartilh\w+/i, 'partilh…'], [/\bgerenciar\b/i, 'gerir'],
  [/\barquivos?\b(?! jur[ií]dico| digital| pessoal)/i, 'ficheiro'], [/\bmouse\b/i, 'rato'], [/\bcelular\b/i, 'telemóvel'], [/\bequipe\b/i, 'equipa'], [/\bcadastr\w+/i, 'registo'],
  [/\bconfigura[cç][aã]o\b/i, 'definições'], [/\bsalvo\b/i, 'guardado'], [/\bacessar\b/i, 'aceder'], [/\bpasta de trabalho\b/i, 'livro']];

function* walk(p) {
  const st = fs.statSync(p);
  if (st.isFile()) { if (EXT.has(path.extname(p))) yield p; return; }
  for (const e of fs.readdirSync(p, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    yield* walk(path.join(p, e.name));
  }
}

// texto "humano": literais com espaços e comentários; ignora SQL, URLs, caminhos e atributos de HTML
const SQL = /^\s*(select|update|delete|insert|create|alter|drop|pragma|with|vacuum|analyze)\b/i;
const STRING = /(['"`])((?:\\.|(?!\1).)*?)\1/g;
function* humanText(file, src) {
  const lines = src.split(/\r?\n/); // CRLF (Windows) ou LF (Linux): o resultado tem de ser o mesmo
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const parts = [];
    for (const m of l.matchAll(STRING)) {
      let t = m[2];
      if (SQL.test(t) || t.length < 9 || !/\s/.test(t)) continue;
      if (t.includes('<')) t = [...t.matchAll(/>([^<>]+)</g)].map((x) => x[1]).join(' ');
      t = t.replace(/\$\{[^}]*\}/g, ' ').trim();
      if (t.length > 8 && /\s/.test(t)) parts.push(t);
    }
    const c = /(?:\/\/|\/\*|^\s*\*|#|<!--)\s*(.+)$/.exec(l);
    if (c && /\s/.test(c[1]) && !/^\s*['"`]/.test(c[1])) parts.push(c[1]);
    if (/\.(md|yml)$/.test(file) && !l.startsWith('    ')) parts.push(l);
    for (const t of parts) yield [i + 1, t];
  }
}

const CODE = /=>|\bAND\b|\bFROM\b|\bOR\b|\.then\(|\(\)|e\.message|\/library|unbalanced|addEventListener|'failed'/;
let problems = 0;
for (const root of ROOTS) {
  if (!fs.existsSync(root)) continue;
  for (const f of walk(root)) {
    if (f.endsWith('verificar-idioma.mjs')) continue;
    for (const [n, t] of humanText(f, fs.readFileSync(f, 'utf8'))) {
      const en = EN.exec(t);
      const br = BR.find(([re]) => re.test(t));
      if (en && CODE.test(t)) continue; // trechos de código (SQL, funções) não contam
      if ((en && !/[ãõçáéíóúâêô]/i.test(t)) || br) {
        console.log(`${f}:${n}  ${br ? `[Brasil → ${br[1]}] ` : '[inglês?] '}${t.slice(0, 110)}`);
        problems++;
      }
    }
  }
}
console.log(problems ? `\n${problems} ocorrência(s) a rever.` : 'Sem palavras inglesas nem brasileirismos detetados.');
process.exit(problems ? 1 : 0);
