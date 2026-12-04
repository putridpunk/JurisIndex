import { view, $, esc, plural, api, jsonOpts, toast, refresh, fmtSize, fmtDateTime } from '../core.js';

export default async function diagnostics({ live }) {
  const d = await api('/diagnostics');
  if (!live()) return;
  const up = d.uptimeSeconds >= 3600 ? `${Math.floor(d.uptimeSeconds / 3600)} h ${Math.floor((d.uptimeSeconds % 3600) / 60)} min` : `${Math.max(1, Math.floor(d.uptimeSeconds / 60))} min`;
  const rows = [
    ['Versão', d.version], ['Documentos', `${d.documents} (${d.trash} na lixeira)`], ['Base de dados', `${fmtSize(d.db.bytes)}${d.db.freeBytes ? ` (${fmtSize(d.db.freeBytes)} livres por recuperar)` : ''}`],
    ['Última manutenção', d.db.lastMaintenance ? fmtDateTime(d.db.lastMaintenance) : 'nunca'], ['Aplicação ligada há', up], ['Memória em uso', d.memoryMb + ' MB'],
    ['OCR em fila', String(d.ocrQueue)], ['Sistema', d.platform], ['Node', d.node], ['Pasta de dados', d.dataDir], ['Ficheiro de registo', d.logFile],
  ];
  const report = rows.map(([k, v]) => `${k}: ${v}`).join('\n') + '\n\nRegisto recente:\n' + d.logs.map((l) => `${l.at} [${l.level}] ${l.msg}`).join('\n');
  view.innerHTML = `
    <div class="page-head"><div><h1>Diagnóstico</h1><p>Estado da aplicação e erros recentes. Se precisar de ajuda, copie este relatório e envie-o a quem o apoia. Não inclui o conteúdo dos seus documentos.</p></div>
      <div class="actions"><button class="btn primary" id="dgCopy">Copiar relatório</button><a class="btn" href="#/manutencao">Voltar à manutenção</a></div></div>
    <div class="maint one"><section class="card"><h2>Estado</h2><dl class="kv">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
        <div class="actions" style="margin-top:14px"><button class="btn" id="dgOpt">Otimizar a base de dados</button><button class="btn" id="dgVac">Otimizar e recuperar espaço</button></div>
        <p class="hint">A otimização corre sozinha uma vez por semana. “Recuperar espaço” demora mais e não deve ser feita durante um OCR.</p></section>
      <section class="card"><h2>Registo recente</h2>${d.logs.length ? `<ul class="logs">${d.logs.map((l) => `<li class="${esc(l.level)}"><time>${esc(fmtDateTime(l.at))}</time> <b>${esc(l.level)}</b> ${esc(l.msg.slice(0, 400))}</li>`).join('')}</ul>` : '<p class="muted">Sem avisos nem erros. Tudo bem.</p>'}</section></div>`;
  $('#dgCopy').onclick = async () => { try { await navigator.clipboard.writeText(report); toast('Relatório copiado.'); } catch { toast('Não foi possível copiar automaticamente.', true); } };
  const maintain = (vacuum) => async () => {
    try { const r = await api('/maintenance/db', jsonOpts('POST', { vacuum })); toast(`Concluído em ${(r.ms / 1000).toFixed(1)} s (${fmtSize(r.beforeBytes)} → ${fmtSize(r.afterBytes)}).`); refresh(); } catch (e) { toast(e.message, true); }
  };
  $('#dgOpt').onclick = maintain(false);
  $('#dgVac').onclick = maintain(true);
  void plural;
}
