import { view, $, esc, api, jsonOpts, toast, getSettings } from '../core.js';
import { startTutorial } from '../tutorial.js';
import { SHORTCUTS } from '../shortcuts.js';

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
  ['Como realço uma passagem de um PDF?', `<p>Na ficha do documento, selecione o texto no visualizador, escolha a cor e carregue em «Realçar seleção». O realce fica guardado como excerto, com a página, e pode ser copiado com a citação.</p>`],
  ['Como acompanho prazos?', `<p>Em <a href="#/prazos">«Prazos»</a> pode registar prazos e usar a calculadora. Os que estiverem a chegar aparecem no painel inicial. A contagem é uma ajuda: confirme sempre com a lei.</p>`],
  ['Como comparo duas versões de um documento?', `<p>Na ficha do documento, use «Comparar com outro documento…» e escolha o outro. A aplicação mostra o que foi acrescentado, removido e alterado.</p>`],
  ['A aplicação diz se um diploma foi revogado?', `<p>Não. Os diplomas citados têm ligações para o Diário da República e o EUR-Lex, onde pode confirmar a versão em vigor. Depois, use «Registar vigência» para guardar o que confirmou, com a data.</p>`],
  ['Como levo os prazos para o calendário do telemóvel?', `<p>Em <a href="#/prazos">«Prazos»</a>, use «Exportar para o calendário (.ics)» e abra o ficheiro no Outlook, Google Calendar ou noutra aplicação de calendário. Também pode ativar o aviso diário do Windows.</p>`],
  ['Posso descarregar o PDF com os meus realces?', `<p>Sim. Na ficha de um PDF com realces, comentários ou desenhos, use «Descarregar PDF com realces». Recebe uma cópia; o original fica como estava.</p>`],
  ['Como desenho ou sublinho à mão num PDF?', `<p>No visualizador do PDF, carregue em «Desenhar», escolha a cor e a espessura e desenhe com o rato, o dedo ou uma caneta. Use «Desfazer traço» ou «Borracha» para corrigir. Se preferir o teclado, realce o texto e escreva um comentário.</p>`],
  ['Os acórdãos em duas colunas aparecem desordenados na pesquisa. E agora?', `<p>Os documentos novos já são lidos coluna a coluna. Para os que importou antes, vá a «Manutenção» e use «Reanalisar PDF».</p>`],
  ['O que é o mapa de citações?', `<p>Em <a href="#/mapa">«Mapa de citações»</a> vê quais documentos citam quais (setas) e quais diplomas são citados por vários deles (quadrados). Pode ver só uma coleção. Por baixo do desenho há a mesma informação em lista.</p>`],
  ['Como junto tudo o que tenho sobre um processo?', `<p>Em <a href="#/colecoes">«Coleções»</a>, use «Resumo (PDF ou Word)» na coleção do processo. Fica um único ficheiro com os documentos, a cronologia, os prazos, os excertos e os diplomas citados. As notas privadas só entram se o pedir.</p>`],
  ['Como faço um modelo de uma peça com campos para preencher?', `<p>Em <a href="#/clausulas">«Cláusulas»</a>, escreva o texto e ponha <b>[[nome do campo]]</b> onde falta preencher algo, por exemplo [[Nome do autor]]. Depois use «Usar como modelo»: preenche os campos, vê o texto a atualizar e copia-o ou descarrega-o em Word.</p>`],
  ['Como leio um documento sem distrações?', `<p>Na ficha do documento, carregue em «Leitura focada»: o menu e os painéis desaparecem e fica só o documento. Carregue em Esc para voltar.</p>`],
  ['Tenho uma biblioteca no Zotero ou no Mendeley. Posso trazê-la?', `<p>Sim, em <a href="#/upload">«Adicionar documento»</a>, na parte «Importar referências». Exporte a biblioteca em BibTeX ou RIS e escolha o ficheiro. Cada referência vira uma ficha pesquisável; os PDF não vêm no ficheiro, mas pode importá-los à parte pela pasta.</p>`],
  ['Como comparo o que decidiram vários acórdãos?', `<p>Na ficha de cada acórdão, preencha a «Ficha de decisão» (questão, decisão, normas e fundamento). Depois, em <a href="#/decisoes">«Comparar decisões»</a>, vê todas lado a lado, filtra-as e exporta-as para folha de cálculo.</p>`],
  ['Como vejo só o que há de novo numa pesquisa?', `<p>Guarde a pesquisa com «Guardar esta pesquisa». Quando entrarem documentos novos que a satisfaçam, aparece «N novos» junto dela, no painel e na pesquisa. Abra-a e use «Marcar como visto» quando os tiver consultado.</p>`],
  ['A aplicação verifica se a biblioteca está em ordem?', `<p>Sim: uma vez por semana faz uma verificação rápida e, se encontrar problemas, avisa no painel inicial. Pode desligá-la ou fazer a verificação à mão em «Manutenção».</p>`],
  ['A aplicação preenche a ficha de decisão por mim?', `<p>Propõe, não decide. Na «Ficha de decisão» carregue em «Sugerir a partir do texto»: a aplicação procura no acórdão o sentido da decisão, a questão e as normas, e preenche só os campos que estão vazios (a amarelo). É um palpite por palavras: confirme sempre no documento antes de guardar.</p>`],
  ['Tenho as decisões numa folha de cálculo. Posso importá-las?', `<p>Sim. Em <a href="#/decisoes">«Comparar decisões»</a>, use «Importar de um .csv». A folha precisa de uma coluna com o título do documento (ou o seu número) e das colunas Questão, Decisão, Fundamento e Normas. O ficheiro exportado pela própria página tem o formato certo. As fichas que já existem não são substituídas, a menos que o peça.</p>`],
  ['Como me lembro de voltar a ver um documento?', `<p>Na ficha do documento, use «Lembrar-me de voltar a ver», escolha a data e guarde. No dia aparece no painel inicial, junto dos prazos.</p>`],
  ['Como encontro versões parecidas do mesmo documento?', `<p>Em <a href="#/duplicados">«Procurar documentos duplicados»</a>, a secção «Muito parecidos» analisa o texto de toda a biblioteca (a primeira vez demora) e mostra pares com mais de 80 % de semelhança. Pode ver as diferenças ou manter só um.</p>`],
  ['Como chego depressa a uma página ou a um documento?', `<p>Carregue em <kbd>Ctrl</kbd> + <kbd>K</kbd> (ou no botão «Ir para…» no topo) e escreva algumas letras: aparecem as páginas, as ações e os documentos que correspondem. Use as setas e Enter para abrir.</p>`],
  ['Enviei um documento para a lixeira sem querer. E agora?', `<p>Logo a seguir aparece um aviso com o botão «Desfazer». Se já o perdeu de vista, o documento está na <a href="#/lixeira">Lixeira</a> durante 30 dias.</p>`],
  ['Posso corrigir um autor, uma natureza ou uma data sem abrir o documento?', `<p>Sim. Na tabela da <a href="#/library">biblioteca</a>, carregue no ✎ junto ao valor (ou faça duplo clique), escreva e carregue em Enter. Esc cancela. A data aceita AAAA, AAAA-MM ou AAAA-MM-DD.</p>`],
  ['O que posso fazer a partir do «Ir para…»?', `<p>Além de saltar para páginas e documentos, pode criar um prazo, uma coleção ou uma cláusula, fazer uma cópia de segurança, verificar a biblioteca e exportar referências. Carregue em <kbd>Ctrl</kbd> + <kbd>K</kbd> e escreva o que quer fazer.</p>`],
  ['Posso usar inteligência artificial?', `<p>Opcionalmente, em «Manutenção», pode ligar um modelo que corre <b>neste computador</b> (programa Ollama). Nada sai do computador. As respostas podem ter erros: confirme sempre no documento.</p>`],
  ['Como cito um documento num trabalho?', `<p>Na ficha do documento, carregue em «Citar», escolha o estilo (NP 405, APA ou OSCOLA) e copie. Para uma lista de vários documentos, use «Bibliografia» na biblioteca, que pode imprimir ou levar para o Word.</p>`],
  ['Onde estão guardados os meus documentos?', `<p>Neste computador, numa pasta da aplicação. Nada é enviado para a internet. Se instalou a aplicação com o instalador, os dados ficam em «%LOCALAPPDATA%\\JurisIndex».</p>`],
  ['Como fecho a aplicação?', `<p>Se instalou com o instalador, use o botão «Fechar o JurisIndex» no fim do menu, ou o atalho «Fechar o JurisIndex» do menu Iniciar. Também se fecha sozinha uns minutos depois de fechar a janela, se não estiver a fazer nada.</p>`],
];


export default async function help() {
  view.innerHTML = `
    <div class="page-head"><div><h1>Ajuda e tutorial</h1><p>Respostas rápidas às perguntas mais comuns e o tutorial da aplicação.</p></div></div>
    <section class="card" style="margin-bottom:22px"><h2>Tutorial</h2>
      <p>Um passeio de cerca de 3 minutos pelas funções principais, passo a passo. Pode repeti-lo as vezes que quiser.</p>
      <button class="btn primary lg" id="replayTutorial">Ver o tutorial</button>
      <p class="hint" style="margin-top:14px">O painel inicial tem uma lista de «Primeiros passos» enquanto estes não estiverem todos feitos. <button class="btn sm" id="showChecklist" type="button">Mostrar a lista outra vez</button></p></section>
    <section><h2 style="margin-bottom:12px">Perguntas frequentes</h2>
      <div class="faq">${FAQ.map(([q, a]) => `<details class="card"><summary>${esc(q)}</summary><div class="faqbody">${a}</div></details>`).join('')}</div></section>
    <section style="margin-top:26px"><h2 style="margin-bottom:12px">Atalhos de teclado</h2>
      <p class="hint">Carregue em <kbd>?</kbd> em qualquer página para ver esta lista. Os atalhos de uma tecla só funcionam quando não está a escrever e podem ser desligados em «Acessibilidade e leitura».</p>
      <div class="card"><dl class="kv">${SHORTCUTS.map(([k, d]) => `<dt><kbd>${esc(k)}</kbd></dt><dd>${esc(d)}</dd>`).join('')}</dl></div></section>`;
  $('#replayTutorial').onclick = () => startTutorial(0);
  $('#showChecklist').onclick = async () => { try { await api('/settings', jsonOpts('PUT', { checklistHidden: false })); await getSettings(true); toast('A lista volta a aparecer no painel inicial, até estar completa.'); } catch (e) { toast(e.message, true); } };
}
