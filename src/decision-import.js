/** Importação de fichas de decisão a partir de uma folha de cálculo (.csv): o mesmo formato que a exportação cria. */
import { parseCsv } from './csv.js';
import { norm } from './util.js';
import * as store from './db.js';

// nomes de colunas aceites (sem acentos, minúsculas) → campo
const COLUMNS = {
  id: ['id', 'n.o', 'numero'], title: ['documento', 'titulo', 'acordao', 'processo'],
  question: ['questao', 'questao decidida', 'pergunta'], outcome: ['decisao', 'sentido', 'sentido da decisao', 'resultado'],
  grounds: ['fundamento', 'fundamentos', 'razoes'], norms: ['normas', 'normas aplicadas', 'disposicoes'],
};
const OUTCOME_BY_NORM = new Map(store.OUTCOMES.map((o) => [norm(o), o]));

const unformula = (v) => String(v ?? '').replace(/^'(?=[=+\-@])/, '').trim(); // a exportação protege células que começam por =, +, - ou @

/** Lê o ficheiro e procura, para cada linha, o documento a que pertence (pelo número ou pelo título). */
export function previewDecisions(text) {
  const table = parseCsv(text);
  if (table.length < 2) return { rows: [], error: 'O ficheiro não tem linhas de dados. A primeira linha deve ter os nomes das colunas.' };
  const head = table[0].map((h) => norm(h));
  const col = {};
  for (const [field, names] of Object.entries(COLUMNS)) col[field] = head.findIndex((h) => names.includes(h));
  if (col.id < 0 && col.title < 0) return { rows: [], error: 'Falta a coluna «Documento» (o título do acórdão) ou «Id».' };
  if (col.question < 0 && col.outcome < 0 && col.grounds < 0 && col.norms < 0) return { rows: [], error: 'Não encontrei nenhuma coluna de decisão (Questão, Decisão, Fundamento ou Normas).' };
  const get = (r, f) => (col[f] >= 0 ? unformula(r[col[f]]) : '');
  const rows = table.slice(1, 2001).map((r, i) => {
    const out = { line: i + 2, title: get(r, 'title'), question: get(r, 'question'), outcome: get(r, 'outcome'), grounds: get(r, 'grounds'), norms: get(r, 'norms'), status: 'ok', docId: null, matched: null, warning: '' };
    const idv = get(r, 'id');
    let docs = [];
    if (/^\d+$/.test(idv)) { const d = store.getRow(Number(idv)); if (d && !d.deleted_at) docs = [d]; }
    if (!docs.length && out.title) docs = store.db.prepare("SELECT id, title FROM documents WHERE deleted_at = '' AND title_sort = ? LIMIT 3").all(norm(out.title));
    if (docs.length === 1) { out.docId = docs[0].id; out.matched = docs[0].title; out.existing = !!store.getDecision(docs[0].id); }
    else out.status = docs.length > 1 ? 'ambíguo: há vários documentos com este título' : 'sem correspondência: não há nenhum documento com este título';
    if (out.outcome) {
      const known = OUTCOME_BY_NORM.get(norm(out.outcome));
      if (known) out.outcome = known; else { out.warning = `Decisão «${out.outcome}» desconhecida: fica em branco.`; out.outcome = ''; }
    }
    if (!out.question && !out.outcome && !out.grounds && !out.norms && !out.warning) out.status = 'linha sem dados de decisão';
    return out;
  });
  return { rows };
}

/** Guarda as fichas escolhidas. Sem `overwrite`, as fichas que já existem não são tocadas. */
export function importDecisions(items, { overwrite = false } = {}) {
  const out = { saved: 0, skipped: 0, errors: 0 };
  for (const it of items.slice(0, 2000)) {
    try {
      const id = Number(it.docId);
      const doc = id ? store.getRow(id) : null;
      if (!doc || doc.deleted_at) { out.errors++; continue; }
      if (!overwrite && store.getDecision(id)) { out.skipped++; continue; }
      if (store.setDecision(id, it)) out.saved++; else out.errors++;
    } catch { out.errors++; }
  }
  return out;
}
