import { view, $, esc, plural, api } from '../core.js';

export default async function articles({ params, live }) {
  const q = params.q || '';
  const list = await api('/articles?' + new URLSearchParams(q ? { q } : {}));
  if (!live()) return;
  view.innerHTML = `
    <div class="page-head"><div><h1>Artigos citados</h1><p>Artigos de códigos e leis que aparecem citados nos seus documentos (por exemplo “artigo 483.º do Código Civil”), pelos mais citados. Reconhecidos automaticamente a partir do texto: confirme sempre no documento.</p></div></div>
    <form class="libbar" id="artSearch"><label class="sr" for="artq">Procurar por código ou número</label><input id="artq" type="search" value="${esc(q)}" placeholder="Ex.: Código Civil ou 483" autocomplete="off"><button class="btn primary">Procurar</button></form>
    ${list.length ? `<div class="tablewrap"><table class="docs"><thead><tr><th>Código ou diploma</th><th>Artigo</th><th>Documentos</th><th>Citações</th></tr></thead><tbody>
      ${list.map((a) => `<tr><td>${esc(a.codeLabel)}</td><td><b>art. ${esc(a.art.replace('-', '-').toUpperCase())}.º</b></td>
        <td><a href="#/library?artigo=${encodeURIComponent(a.codeKey + '~' + a.art)}">${plural(a.docs, 'documento', 'documentos')}</a></td><td>${a.mentions}</td></tr>`).join('')}
    </tbody></table></div>`
    : `<div class="card empty"><h2>${q ? 'Nenhum artigo encontrado' : 'Ainda não há artigos reconhecidos'}</h2><p>${q ? 'Experimente outro termo.' : 'Quando os seus documentos citarem artigos de códigos conhecidos (Código Civil, Penal, de Processo, do Trabalho, RGPD, Constituição…), aparecem aqui.'}</p></div>`}`;
  $('#artSearch').onsubmit = (e) => { e.preventDefault(); const v = $('#artq').value.trim(); location.hash = '#/artigos' + (v ? '?q=' + encodeURIComponent(v) : ''); };
}
