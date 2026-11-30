import { view, $, esc } from '../core.js';
import { startTutorial } from '../tutorial.js';

const FAQ = [
  ['Como adiciono documentos?', `<p>Em <a href="#/upload">«Adicionar documento»</a>, arraste os ficheiros para a zona indicada ou carregue em «Escolher ficheiros no computador». Reveja os dados sugeridos e carregue em «Guardar documento».</p>
    <p>Para muitos documentos de uma vez, use «Importar uma pasta inteira». Para uma página da internet, cole o endereço em «Guardar uma página web».</p>`],
  ['Como encontro um documento?', `<p>Escreva uma palavra na caixa de pesquisa do topo e carregue em «Pesquisar». Procura nos títulos, autores, palavras-chave, notas e <b>dentro do texto</b> dos documentos, sem se importar com maiúsculas ou acentos.</p>
    <p>Em «Pesquisa avançada» pode combinar vários critérios. Use aspas para uma expressão exata, por exemplo “cláusula penal”.</p>`],
  ['O que significa «Sugerido — confirme»?', `<p>A aplicação leu o documento e adivinhou aquele dado (título, autor, data…). Pode estar certo ou errado: <b>confirme ou corrija</b> antes de guardar. A marca desaparece assim que alterar o campo.</p>`],
  ['O que é «Por rever»?', `<p>Quando importa uma pasta inteira, os documentos ficam guardados logo, com os dados sugeridos, e marcados com a etiqueta «Por rever». Use <a href="#/rever">«Rever um a um»</a> para os confirmar com calma. A etiqueta sai quando guarda cada ficha.</p>`],
  ['O meu PDF não aparece na pesquisa por texto. Porquê?', `<p>Provavelmente é uma digitalização (fotografias das páginas), sem texto que se possa pesquisar. Na ficha do documento, carregue em «Tornar pesquisável (OCR)». A leitura faz-se em segundo plano e pode continuar a trabalhar.</p>`],
  ['Como faço uma cópia de segurança?', `<p>Em <a href="#/manutencao">«Manutenção»</a> pode criar uma cópia agora (um ficheiro .zip) ou ativar a <b>cópia automática</b> para uma pasta, por exemplo num disco externo. Guarde sempre uma cópia fora deste computador.</p>`],
  ['Apaguei um documento sem querer. Posso recuperá-lo?', `<p>Sim. Os documentos eliminados ficam <b>30 dias na <a href="#/lixeira">Lixeira</a></b> e podem ser restaurados. Só desaparecem de vez depois disso ou se escolher «Eliminar de vez».</p>`],
  ['Como aumento o tamanho do texto ou mudo as cores?', `<p>Carregue em <b>«Acessibilidade»</b> (no topo, ou no fim do menu). Pode aumentar o texto, usar um tipo de letra para dislexia, escolher cores escuras ou de alto contraste, e pedir a leitura em voz alta. Atalho: Ctrl + Alt + Mais ou Menos.</p>`],
  ['Como junto documentos de um mesmo processo?', `<p>Crie uma <a href="#/colecoes">coleção</a> (por exemplo, o nome do processo ou do cliente) e, na biblioteca, selecione os documentos e use «Adicionar a coleção». Um documento pode estar em várias coleções.</p>`],
  ['Como cito um documento num trabalho?', `<p>Na ficha do documento, carregue em «Citar», escolha o estilo (NP 405, APA ou OSCOLA) e copie. Para uma lista de vários documentos, use «Bibliografia» na biblioteca, que pode imprimir ou levar para o Word.</p>`],
  ['Onde estão guardados os meus documentos?', `<p>Neste computador, numa pasta da aplicação. Nada é enviado para a internet. Se instalou a aplicação com o instalador, os dados ficam em «%LOCALAPPDATA%\\JurisIndex».</p>`],
  ['Como fecho a aplicação?', `<p>Se instalou com o instalador, use o botão «Fechar o JurisIndex» no fim do menu, ou o atalho «Fechar o JurisIndex» do menu Iniciar. Também se fecha sozinha uns minutos depois de fechar a janela, se não estiver a fazer nada.</p>`],
];

const SHORTCUTS = [
  ['/', 'Ir para a caixa de pesquisa'], ['Ctrl + Alt + Mais ou Menos', 'Aumentar ou diminuir o texto'],
  ['Ctrl + Enter', 'Guardar e passar ao seguinte (na revisão de documentos)'], ['Esc', 'Fechar uma janela ou o tutorial'],
];

export default async function help() {
  view.innerHTML = `
    <div class="page-head"><div><h1>Ajuda e tutorial</h1><p>Respostas rápidas às perguntas mais comuns e o tutorial da aplicação.</p></div></div>
    <section class="card" style="margin-bottom:22px"><h2>Tutorial</h2>
      <p>Um passeio de cerca de 3 minutos pelas funções principais, passo a passo. Pode repeti-lo as vezes que quiser.</p>
      <button class="btn primary lg" id="replayTutorial">Ver o tutorial</button></section>
    <section><h2 style="margin-bottom:12px">Perguntas frequentes</h2>
      <div class="faq">${FAQ.map(([q, a]) => `<details class="card"><summary>${esc(q)}</summary><div class="faqbody">${a}</div></details>`).join('')}</div></section>
    <section style="margin-top:26px"><h2 style="margin-bottom:12px">Atalhos de teclado</h2>
      <div class="card"><dl class="kv">${SHORTCUTS.map(([k, d]) => `<dt><kbd>${esc(k)}</kbd></dt><dd>${esc(d)}</dd>`).join('')}</dl></div></section>`;
  $('#replayTutorial').onclick = () => startTutorial(0);
}
