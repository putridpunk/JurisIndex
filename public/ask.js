import { esc, api, jsonOpts, dialog, toast } from './core.js';

/** «Perguntar à coleção»: o assistente local responde só com passagens dos documentos da coleção e indica as fontes. */
export async function askCollection(id, name) {
  const st = await api('/semantic/status').catch(() => ({ enabled: false }));
  if (!st.enabled) {
    toast('Para perguntar à coleção, ative o assistente e escolha o modelo da pesquisa por significado em Manutenção.', true);
    return;
  }
  const v = await dialog({ title: 'Perguntar a «' + name + '»', ok: 'Perguntar',
    text: 'O assistente procura as passagens mais próximas nos documentos desta coleção e responde só com elas, indicando as fontes. Tudo corre neste computador e pode demorar alguns minutos.',
    fields: '<div class="field"><label for="ask_q">A sua pergunta</label><textarea id="ask_q" name="question" rows="3" maxlength="1500" required></textarea></div>' });
  if (!v?.question.trim()) return;
  toast('A procurar nas fontes e a pensar… pode continuar a usar a aplicação.');
  try {
    const r = await api(`/collections/${id}/ask`, jsonOpts('POST', { question: v.question }));
    const src = r.sources.map((s) => `<li><b>[${s.n}]</b> <a href="#/doc/${s.docId}${s.page ? '?page=' + s.page : ''}">${esc(s.title)}${s.page ? ', p. ' + s.page : ''}</a><br><span class="muted">${esc(s.text)}${s.text.length >= 300 ? '…' : ''}</span></li>`).join('');
    await dialog({ title: 'Resposta', cancel: 'Fechar', ok: '', text: 'Gerada por um modelo de linguagem a partir das passagens abaixo. Pode conter erros: confirme sempre nas fontes.',
      onOpen: (d) => d.querySelectorAll('.ask-src a').forEach((a) => { a.onclick = () => d.close(); }), // abrir uma fonte fecha a janela
      fields: `<p class="ask-answer" style="white-space:pre-wrap">${esc(r.answer)}</p>${r.sources.length ? `<h3>Fontes</h3><ol class="ask-src" style="list-style:none;padding:0">${src}</ol>` : '<p class="hint">Nenhuma fonte desta coleção ajuda a responder, por isso não há passagens para mostrar.</p>'}` });
  } catch (e) { toast(e.message, true); }
}
