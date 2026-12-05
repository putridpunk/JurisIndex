/* Tutorial guiado: aparece na primeira utilização, pode ser saltado e repetido quando se quiser. */
import { $, $$, api, jsonOpts, toast, sleep, getSettings } from './core.js';

const SKIP_LABEL = 'Já sei como a app funciona';

// Pré-visualização (desenhada, não é um documento real) do que aparece depois de escolher um ficheiro: a página real
// ainda está vazia nesta altura do tutorial.
const PREVIEW_REVIEW = `<div class="tut-exemplo" aria-hidden="true">
  <span class="tut-exemplo-tag">Exemplo do que vai ver</span>
  <div class="tp-steps"><span class="tp-step done"><i>1</i>Escolha os ficheiros</span><span class="tp-step now"><i>2</i>Reveja os dados</span><span class="tp-step"><i>3</i>Guarde</span></div>
  <div class="tp-card">
    <div class="tp-head"><span class="extbadge pdf">PDF</span><b>acordao-exemplo.pdf</b><span class="tp-muted">2 páginas</span></div>
    <div class="tp-grid">
      <div><small>Título</small><div class="tp-field">Acórdão do Supremo Tribunal de Justiça<em>Sugerido — confirme</em></div></div>
      <div><small>Data</small><div class="tp-field">14 mar. 2021<em>Sugerido — confirme</em></div></div>
      <div><small>Palavras-chave</small><div class="tp-field"><span class="tp-chip">responsabilidade civil</span><span class="tp-chip">nexo de causalidade</span></div></div>
    </div>
    <div class="tp-actions"><span class="btn sm">Alterar detalhes</span><span class="btn sm">Retirar</span></div>
  </div>
  <div class="tp-save"><span class="btn primary">Guardar documento</span></div>
</div>`;

// Cada passo pode mudar de página (route), realçar uma zona (target) e precisar de pelo menos um documento (needsDoc).
const STEPS = [
  { route: '#/', title: 'Bem-vindo ao JurisIndex',
    text: `<p>O JurisIndex é a sua <b>biblioteca jurídica pessoal</b>: guarda os seus documentos, ajuda a encontrá-los depressa e mantém tudo organizado.</p>
      <p>Este tutorial demora cerca de <b>3 minutos</b>. Vai mostrar-lhe, passo a passo, onde está cada coisa. Pode sair quando quiser com o botão «${SKIP_LABEL}» e voltar a vê-lo mais tarde em «Ajuda e tutorial», no menu.</p>` },
  { route: '#/', target: '.hero', title: 'A página inicial',
    text: `<p>Esta é a <b>página inicial</b>. A caixa grande serve para <b>pesquisar</b>: escreva o que procura (um nome, uma palavra, um tema) e carregue em «Pesquisar».</p>
      <p>Mais abaixo vê os documentos adicionados e abertos recentemente, os seus favoritos e as suas coleções.</p>` },
  { route: '#/', target: '.sidebar nav', title: 'O menu à esquerda',
    text: `<p>O <b>menu à esquerda</b> leva-o a todas as áreas da aplicação e está sempre visível, por isso nunca se perde.</p>
      <p>Carregue no nome <b>JurisIndex</b>, no topo do menu, para voltar à página inicial. O botão pequeno ao lado da pesquisa (ou <kbd>Ctrl</kbd> + <kbd>B</kbd>) <b>esconde o menu</b> para ter mais espaço, e volta a mostrá-lo.</p>
      <p>A caixa de pesquisa no topo da página também está sempre à mão, em qualquer ecrã.</p>
      <p>Para ir depressa a qualquer página, ação ou documento, carregue em <kbd>Ctrl</kbd> + <kbd>K</kbd> (ou em «Ir para…», no topo) e escreva algumas letras.</p>` },
  { route: '#/upload', target: '#drop', title: 'Adicionar documentos',
    text: `<p>Para guardar um documento, <b>arraste o ficheiro para esta zona</b> ou carregue em «Escolher ficheiros no computador». Também pode arrastar ficheiros ou pastas para <b>qualquer página da janela</b>: a aplicação abre este ecrã já com eles.</p>
      <p>Aceita PDF, Word, texto, e-mails, imagens digitalizadas e outros. Pode escolher <b>vários de uma só vez</b>, importar uma <b>pasta inteira</b> ou guardar uma <b>página da internet</b>.</p>` },
  { route: '#/upload', target: '#step2', title: 'Rever e guardar', preview: PREVIEW_REVIEW,
    text: `<p>Depois de escolher um ficheiro, a aplicação lê-o e <b>sugere</b> o título, o autor, a data e as palavras-chave.</p>
      <p>Os campos com a marca <b>«Sugerido — confirme»</b> devem ser revistos. Quando estiver tudo certo, carregue no botão grande <b>«Guardar documento»</b>, no fundo da página.</p>
      <p>Se o PDF for uma digitalização (fotografia de páginas), a aplicação oferece-se para <b>ler o texto</b> (OCR), para que o documento possa ser pesquisado.</p>` },
  { route: '#/library', target: '.lib', title: 'A biblioteca',
    text: `<p>Aqui estão <b>todos os seus documentos</b>. À esquerda, os <b>filtros</b> (por natureza, categoria, autor, palavra-chave…). Clique no título de uma coluna para <b>ordenar</b>.</p>
      <p>Marque a caixa de vários documentos para os organizar de uma só vez: atribuir categoria, juntar a uma coleção, exportar ou enviar para a lixeira.</p>` },
  { route: '#/search', target: '#bigq', title: 'Pesquisar',
    text: `<p>Escreva o que procura. A pesquisa <b>ignora maiúsculas e acentos</b>, aceita singular e plural e procura <b>dentro do texto</b> dos documentos.</p>
      <p>Para uma expressão exata, use aspas, por exemplo <i>“cláusula penal”</i>. Se escrever mal uma palavra, a aplicação sugere <i>«Quis dizer…?»</i>. Nos resultados vê a <b>página</b> onde o texto aparece.</p>` },
  { route: 'doc', target: '#meta', needsDoc: true, title: 'A ficha de um documento',
    text: `<p>Ao abrir um documento, vê o <b>ficheiro à esquerda</b> e os <b>dados à direita</b>.</p>
      <p>Nos botões pode <b>descarregar</b>, <b>imprimir</b>, <b>citar</b> (já formatado), <b>ouvir</b> a ficha, <b>editar</b> os dados e marcar como <b>favorito</b>.</p>
      <p>Num PDF, a barra por cima do documento tem as páginas, o zoom, a pesquisa e «Realçar seleção». O botão <b>«Mais»</b> abre a categoria do realce, o filtro de realces e o desenho à mão.</p>` },
  { route: 'doc', target: '#annForm', needsDoc: true, title: 'Excertos, notas e coleções',
    text: `<p>Aqui pode <b>guardar excertos</b> (passagens importantes, com a página e a citação), escrever <b>notas privadas</b> e juntar o documento a uma <b>coleção</b>, por exemplo, por processo ou por cliente.</p>
      <p>Mais abaixo vê os <b>artigos citados</b>, os documentos <b>relacionados</b> e o <b>histórico</b> de alterações.</p>` },
  { route: '#/colecoes', target: '#newCol', title: 'Coleções',
    text: `<p>Uma <b>coleção</b> junta documentos de vários assuntos num só lugar, como uma pasta de trabalho. Um documento pode estar em várias coleções.</p>
      <p>Pode ainda organizar tudo com <b>categorias</b>, <b>etiquetas</b> e <b>palavras-chave</b> (em «Palavras-chave e categorias») e partilhar uma coleção com um colega.</p>` },
  { route: '#/prazos', target: '#calc', title: 'Prazos e lembretes',
    text: `<p>Registe <b>prazos</b> e audiências e deixe a aplicação avisar quando estiverem a chegar. A <b>calculadora</b> conta dias corridos ou úteis, com feriados e férias judiciais.</p>
      <p>É uma ajuda: confirme sempre a contagem com a lei aplicável.</p>` },
  { route: '#/manutencao', target: '#bBackup', title: 'Proteger os seus documentos',
    text: `<p>Faça <b>cópias de segurança</b> com regularidade. Aqui pode criar uma cópia agora ou ativar a <b>cópia automática</b> para uma pasta (por exemplo, num disco externo).</p>
      <p>Se precisar da biblioteca <b>noutro computador</b>, o cartão «Levar a biblioteca para outro computador», mais abaixo, explica como: leva-se uma cópia e, no outro computador, <b>restaura-se</b> (se ainda não tem documentos) ou <b>junta-se</b> (se já tem, sem substituir nada).</p>
      <p>Se eliminar um documento por engano, vai para a <b>Lixeira</b> e fica lá 30 dias, por isso pode recuperá-lo.</p>` },
  { route: '#/', target: '#a11yTop', title: 'Ler com mais conforto',
    text: `<p>O botão <b>«Acessibilidade»</b> permite <b>aumentar o texto</b>, escolher um <b>tipo de letra para dislexia</b>, mudar as cores (escuro, creme, alto contraste), ajustar os espaços e pedir que a aplicação <b>leia em voz alta</b>.</p>
      <p>As suas escolhas ficam guardadas na própria biblioteca: mantêm-se sempre que fechar e voltar a abrir a aplicação, e vão numa cópia de segurança.</p>` },
  { route: '#/ajuda', target: '#replayTutorial', title: 'Está pronto!',
    text: `<p>Já conhece o essencial. Se tiver dúvidas, a página <b>«Ajuda e tutorial»</b> responde às perguntas mais comuns e tem este botão para <b>repetir o tutorial</b> sempre que quiser.</p>
      <p>Comece por adicionar o seu primeiro documento. Bom trabalho!</p>` },
];

let card = null;
let spot = null; // «foco»: realça a zona e escurece ligeiramente o resto da página
let raf = 0;
let index = 0;
let token = 0;
let steps = STEPS;

export const tutorialOpen = () => !!card;

async function firstDocId() {
  try { return (await api('/search?pageSize=1&sort=added&order=desc')).results[0]?.id ?? null; } catch { return null; }
}

function clearHighlight() { $$('.tut-target').forEach((el) => el.classList.remove('tut-target')); }

// Acompanha a zona realçada (mesmo se a página se mexer) e deixa tudo à volta ligeiramente escurecido.
function trackSpot() {
  if (!spot) return;
  const el = $('.tut-target');
  const r = el?.getBoundingClientRect();
  if (r && r.width > 0 && r.height > 0) {
    const pad = 6;
    Object.assign(spot.style, { left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + 2 * pad + 'px', height: r.height + 2 * pad + 'px' });
    spot.classList.add('has-target');
  } else {
    Object.assign(spot.style, { left: '50%', top: '50%', width: '0px', height: '0px' });
    spot.classList.remove('has-target');
  }
  raf = requestAnimationFrame(trackSpot);
}

async function waitFor(selector, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const el = $(selector);
    if (el) return el;
    await sleep(120);
  }
  return null;
}

async function showStep(i) {
  const my = ++token;
  index = Math.max(0, Math.min(i, steps.length - 1));
  const s = steps[index];
  const last = index === steps.length - 1;
  $('#tutCount', card).textContent = `Passo ${index + 1} de ${steps.length}`;
  $('#tutBar', card).value = index + 1;
  $('#tutBar', card).max = steps.length;
  $('#tutTitle', card).textContent = s.title;
  $('#tutText', card).innerHTML = s.text + (s.preview || '');
  card.classList.toggle('has-preview', !!s.preview);
  $('#tutPrev', card).disabled = index === 0;
  $('#tutNext', card).textContent = last ? 'Concluir' : 'Seguinte';
  clearHighlight();

  let hash = s.route;
  if (s.route === 'doc') {
    const id = await firstDocId();
    if (!id) {
      $('#tutText', card).insertAdjacentHTML('beforeend', '<p class="tut-note"><b>Nota:</b> ainda não tem documentos, por isso não há nenhuma ficha para mostrar. Verá esta página assim que adicionar o primeiro.</p>');
      return;
    }
    hash = `#/doc/${id}`;
  }
  if (hash && location.hash !== hash) location.hash = hash;
  if (s.target) {
    const el = await waitFor(s.target);
    if (my !== token) return; // o utilizador já mudou de passo
    if (el) {
      el.classList.add('tut-target');
      // põe a zona realçada na parte de cima do ecrã, para a janelinha do tutorial (em baixo) não a tapar
      window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.scrollY - 110), behavior: 'smooth' });
    }
  }
  $('#tutTitle', card).focus({ preventScroll: true });
}

async function finish(markDone) {
  token++;
  clearHighlight();
  cancelAnimationFrame(raf);
  spot?.remove();
  spot = null;
  card?.remove();
  card = null;
  document.body.classList.remove('tutorial-on');
  document.removeEventListener('keydown', onKey);
  if (markDone) {
    try { await api('/settings', jsonOpts('PUT', { tutorialDone: true })); await getSettings(true); } catch { /* se falhar, volta a aparecer da próxima vez */ }
  }
}

function onKey(e) {
  if (!card) return;
  if (e.key === 'Escape') { e.preventDefault(); skip(); }
  else if (e.target.closest?.('#tutorial') && e.key === 'ArrowRight') { e.preventDefault(); next(); }
  else if (e.target.closest?.('#tutorial') && e.key === 'ArrowLeft') { e.preventDefault(); if (index) showStep(index - 1); }
}
const next = () => (index >= steps.length - 1 ? finish(true).then(() => (location.hash = '#/')) : showStep(index + 1));
const skip = async () => { await finish(true); toast('Tutorial fechado. Pode voltar a vê-lo em «Ajuda e tutorial», no menu.'); };

/** Abre o tutorial (na primeira utilização abre sozinho; depois, quando o utilizador o pedir). */
export function startTutorial(from = 0) {
  if (card) return;
  card = document.createElement('section');
  card.id = 'tutorial';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-labelledby', 'tutTitle');
  card.setAttribute('aria-describedby', 'tutText');
  card.innerHTML = `
    <p class="tut-count" id="tutCount"></p>
    <progress id="tutBar" value="1" max="1" aria-label="Progresso do tutorial"></progress>
    <h2 id="tutTitle" tabindex="-1"></h2>
    <div id="tutText" aria-live="polite"></div>
    <div class="tut-actions"><button type="button" class="btn" id="tutPrev">Anterior</button><button type="button" class="btn primary" id="tutNext">Seguinte</button></div>
    <button type="button" class="btn link" id="tutSkip">${SKIP_LABEL}</button>`;
  spot = document.createElement('div');
  spot.id = 'tutSpot';
  spot.setAttribute('aria-hidden', 'true');
  document.body.append(spot, card);
  document.body.classList.add('tutorial-on');
  trackSpot();
  $('#tutPrev', card).onclick = () => showStep(index - 1);
  $('#tutNext', card).onclick = next;
  $('#tutSkip', card).onclick = skip;
  document.addEventListener('keydown', onKey);
  steps = STEPS;
  showStep(from);
}
