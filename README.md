# JurisIndex

**A sua biblioteca jurídica no computador.** Guarde acórdãos, pareceres, artigos, contratos e e-mails num só sítio e encontre qualquer coisa em segundos, mesmo uma frase que esteja dentro de um PDF com 200 páginas.

Funciona **só no seu computador**: os documentos não saem de lá nem vão para nenhum serviço na internet. Não precisa de conta nem de palavra-passe.

## Para que serve

- **Guardar** os seus documentos (PDF, Word, e-mails, páginas da internet, fotografias de páginas) e arrumá-los por assunto, processo ou cliente.
- **Encontrar** um documento escrevendo uma palavra ou uma frase. A aplicação procura nos títulos, nas suas notas e **dentro do texto** de cada ficheiro, e mostra a página onde o texto aparece.
- **Sublinhar e anotar** as passagens importantes (os «excertos») e voltar a elas quando precisar, com a página e a citação certas.
- **Não perder prazos:** calcula prazos (dias úteis, feriados, férias judiciais) e avisa-o no ecrã inicial.
- **Preparar uma audiência** ou um processo: reúne numa só página os prazos, os documentos mais recentes e as passagens que marcou, e exporta tudo para PDF ou Word.

## Como instalar (Windows)

1. Abra o ficheiro **`JurisIndex-Setup-<versão>.exe`** (duplo clique).
2. Se o Windows mostrar a mensagem **«O Windows protegeu o seu computador»**, carregue em **«Mais informações»** e depois em **«Executar mesmo assim»**. Acontece com programas novos que ainda não são conhecidos da Microsoft; não significa que haja um problema.
3. Siga os passos do instalador (pode deixar tudo como está). Não pede palavra-passe de administrador.
4. No fim, a aplicação abre sozinha na sua própria janela (não precisa de navegador). Nas vezes seguintes, abra o **«JurisIndex»** no menu Iniciar.

Para **fechar**, feche a janela do JurisIndex (ou carregue em Ctrl+Q) ou use o atalho «Fechar o JurisIndex» do menu Iniciar. Se se esquecer, a aplicação fecha-se sozinha uns 3 minutos depois de fechar a janela.

## Primeiros passos

Na primeira vez abre um **tutorial de cerca de 3 minutos** que mostra, passo a passo, onde está cada coisa. Pode saltá-lo quando quiser e voltar a vê-lo em «Ver o tutorial» (no fim do menu) ou na página **«Ajuda e tutorial»**, que também responde às perguntas mais comuns.

O caminho mais simples:

1. Em **«Adicionar documento»**, arraste os seus ficheiros para a janela (ou use «Importar uma pasta inteira» se tiver muitos).
2. A aplicação lê cada documento e **sugere** o título, o autor e a data. Confirme ou corrija e carregue em «Guardar documento».
3. Escreva uma palavra na caixa de pesquisa do topo para encontrar o que procura.

Se um PDF não aparecer nas pesquisas, é provável que seja uma digitalização (uma fotografia das páginas). Na ficha do documento, carregue em **«Tornar pesquisável (OCR)»** e a aplicação lê o texto em segundo plano.

## Os seus documentos estão seguros?

- Tudo fica numa pasta do seu computador (`%LOCALAPPDATA%\JurisIndex`). Nada é enviado para a internet.
- Um documento apagado vai para a **lixeira** e pode ser recuperado durante 30 dias.
- Faça **cópias de segurança** em «Manutenção» e guarde-as **fora do computador** (disco externo ou outra pasta na nuvem). Pode ativar a cópia automática para uma pasta à sua escolha.
- Ao atualizar para uma versão nova, a aplicação faz sozinha uma cópia da biblioteca antes de a migrar.

**O que a aplicação ainda não faz (importante):**

- **Não tem bloqueio por palavra-passe e a biblioteca não é cifrada.** Quem puder entrar na sua conta do Windows, ou ficar com o disco, consegue abrir os documentos. Se tem documentos sensíveis (por exemplo, de clientes ou processos), proteja o computador: use uma palavra-passe forte no Windows, bloqueie o ecrã quando se ausentar e ative a cifra do disco (BitLocker, em «Cifragem do dispositivo»).
- **As cópias de segurança também não são cifradas.** Guarde-as num sítio que só você controla.
- A aplicação responde apenas neste computador (endereço `127.0.0.1`), mas outras contas de utilizador do mesmo computador podem, em teoria, aceder-lhe enquanto estiver aberta. Feche-a quando terminar.

## Assistente e pesquisa por significado (opcionais)

Se tiver o programa gratuito [Ollama](https://ollama.com) instalado, a aplicação pode **resumir** um documento, **explicá-lo em linguagem simples**, responder a perguntas sobre um processo e pesquisar **pelo sentido** (encontra «cessação do contrato» mesmo que o texto diga «resolução do arrendamento»). Tudo corre no seu computador e vem **desligado**; ative-o em «Manutenção». O assistente pode enganar-se: confirme sempre no texto do documento.

## Desinstalar

Use **«Aplicações e funcionalidades»** do Windows (em «Definições»), o atalho «Desinstalar o JurisIndex» do menu Iniciar ou o ficheiro `unins000.exe` da pasta da aplicação, **com a aplicação fechada**. Se estiver aberta, o desinstalador pára e avisa-o de que tem de a fechar primeiro, sem apagar nada. Atenção: remove **tudo** o que pertence ao JurisIndex (ficheiros da aplicação, atalhos, aviso diário de prazos, cache do OCR e a biblioteca com documentos, fichas, notas e excertos), depois de lhe pedir confirmação. Faça antes uma cópia de segurança em «Manutenção». As cópias guardadas noutras pastas não são apagadas.

## Licença

O JurisIndex é de **uso livre e gratuito, mas não comercial**, ao abrigo da licença [PolyForm Noncommercial 1.0.0](LICENSE). Pode usá-lo, estudá-lo e modificá-lo para uso pessoal, estudo e investigação, e é de uso livre para instituições de ensino, organizações de caridade e organismos públicos. **Não pode ser usado para fins comerciais**, por exemplo, para trabalho remunerado numa empresa ou num escritório, nem vendido ou incluído num produto pago. Para um uso comercial, peça autorização ao autor. O texto oficial está em [LICENSE](LICENSE) (em inglês, é o único que vale juridicamente) e é mostrado, com um resumo em português, durante a instalação. O programa é fornecido «tal como está», sem garantias.

## Dúvidas ou problemas

Veja primeiro a página **«Ajuda e tutorial»** dentro da aplicação. No topo dessa página estão os contactos para dúvidas e para relatar erros.

---

# Para quem desenvolve

O resto deste ficheiro é técnico: como executar a partir do código, a lista completa de funcionalidades, a arquitetura e os testes.

## Executar a partir do código

```
npm install
npm start          # http://127.0.0.1:3000
```

Variáveis opcionais: `PORT`, `HOST` (por omissão `127.0.0.1`, apenas local), `JURIS_DATA` (pasta de dados, por omissão `./data`), `JURIS_MAX_MB` (limite por ficheiro, 100).

Para construir o instalador (precisa de [Inno Setup 6](https://jrsoftware.org/isinfo.php)): `npm run build:installer` → `dist\JurisIndex-Setup-<versão>.exe`. `installer\test-installer.ps1` testa instalação, bloqueio do desinstalador com a app aberta, fecho automático e remoção total.

## Lista completa de funcionalidades

- **Texto fiel em PDF com colunas:** a extração lê pela posição das palavras: páginas em duas ou três colunas (acórdãos, artigos) são lidas coluna a coluna, as tabelas simples ficam com as células separadas por «|» e as palavras cortadas no fim da linha voltam a juntar-se. Para aplicar a PDF já importados, use «Reanalisar PDF» em Manutenção.
- **Documentos:** PDF, Word (DOCX/DOC), TXT, RTF, ODT, HTML, e-mails (EML e MSG, com os anexos; a importação de pastas mantém a **data do e-mail**, marca a natureza «E-mail» e os anexos herdam a data e ficam com a etiqueta «anexo») e imagens (JPG/PNG/WEBP/BMP); **digitalização direta** com o scanner (Windows). Carregar com revisão dos metadados sugeridos, em lote, ou importar pastas inteiras; **guardar páginas web** (cópia só com texto); pasta vigiada que importa sozinha.
- **Pesquisa:** título, autor, palavras-chave, natureza, descrição, notas e texto integral; ignora maiúsculas e acentos, aceita singular/plural, frases entre aspas e filtros; **"Quis dizer…?"** corrige gralhas com o vocabulário da biblioteca; favorece palavras que aparecem juntas. Os resultados indicam a **página** do PDF.
- **OCR** (português, inglês, francês, espanhol): lê documentos digitalizados e imagens em segundo plano, endireita páginas tortas e ignora páginas em branco.
- **Organização:** categorias, etiquetas, palavras-chave, coleções, favoritos, notas privadas, pesquisas guardadas, **revisão guiada** dos documentos importados, **histórico de alterações** de cada ficha.
- **Jurídico:** reconhece diplomas, números de processo e ECLI; liga acórdãos e pareceres aos diplomas que citam; **índice de artigos citados** («artigo 483.º do Código Civil»); **documentos com texto semelhante**; excertos guardados com página e citação.
- **Visualizador de PDF próprio:** páginas carregadas só quando aparecem (PDF grandes ficam fluidos), miniaturas, zoom, pesquisa com o termo realçado e **realces** em várias cores, guardados como excertos com a página.
- **Prazos e lembretes:** calculadora (dias corridos ou úteis, feriados nacionais, férias judiciais), lembretes no painel inicial, prazos ligados a documentos e coleções, exportação para o calendário (`.ics`) e **aviso diário do Windows** (tarefa agendada, funciona com a aplicação fechada; o desinstalador remove-a).
- **Cronologia** de uma coleção (processo), **comparação de duas versões** de um documento e **banco de cláusulas e modelos**.
- **Mapa de citações:** desenho dos documentos que citam outros documentos da biblioteca (setas) e dos diplomas citados por vários deles, para toda a biblioteca ou uma coleção; tem sempre a lista equivalente em texto.
- **Resumo de um processo** (coleção) em **PDF ou Word**: documentos, cronologia, prazos, excertos e diplomas citados. As notas privadas só entram se a pessoa o pedir.
- **Modelos de peças com campos:** numa cláusula, `[[nome do campo]]` torna-a um modelo (`[[data|data]]`, `[[valor|numero]]`, `[[factos|longo]]`, `[[hoje]]`); preenche-se numa janela com pré-visualização e copia-se ou descarrega-se em Word. Os campos por preencher ficam visíveis entre parênteses retos.
- **Ficha de decisão e comparação de decisões:** em cada acórdão, a questão decidida, o sentido da decisão (procedente, provido, confirmada…), as normas e o fundamento; uma tabela compara as fichas, com filtros por texto, decisão, tribunal e coleção, e exportação para `.csv`.
- **Sugestão da ficha de decisão:** a aplicação lê o texto do acórdão e propõe o sentido da decisão, a questão a decidir, o sumário (como fundamento) e as normas mais citadas. É um palpite por palavras-chave: preenche só os campos vazios e nada é guardado sem a pessoa confirmar. As fichas também se **importam de um `.csv`** (o ficheiro exportado volta a entrar), ligadas ao documento pelo título ou pelo número.
- **Lembretes «voltar a ver»:** a partir de qualquer documento, com data e aviso no painel inicial (são prazos de um tipo especial).
- **Documentos muito parecidos:** além dos duplicados exatos, encontra versões de um mesmo texto com pequenas diferenças (assinaturas MinHash guardadas e refeitas só se o texto mudar), com ligação para ver as diferenças.
- **Interface fluida:** as páginas entram com uma animação discreta, aparece uma barra de progresso e o esqueleto da página quando algo demora, as janelas e os avisos entram e saem com suavidade, e tudo isto desliga-se com «Reduzir animações» (a opção vem ligada por si se o Windows o pedir). **«Ir para…» (Ctrl + K)** salta para qualquer página, ação ou documento escrevendo algumas letras. Ao enviar documentos para a lixeira, o aviso traz o botão **«Desfazer»**.
- **«Ir para…» também faz ações:** novo prazo, nova coleção, nova cláusula, cópia de segurança, verificar a biblioteca e exportar referências, além de saltar para páginas e documentos.
- **Primeiros passos:** o painel inicial mostra uma lista curta (adicionar um documento, pesquisar, organizar, criar uma coleção, fazer uma cópia, ver o tutorial) que se vai riscando sozinha, pode ser escondida e desaparece quando está completa.
- **Edição direta na tabela da biblioteca:** corrija o autor, a natureza ou a data de um documento no próprio sítio (✎ ou duplo clique; Enter guarda, Esc cancela), com registo no histórico da ficha.
- **Listas grandes:** as listas muito compridas (cláusulas, decisões) mostram-se por partes, com «Mostrar mais», e o browser só desenha o que está à vista. Com 3000 cláusulas, a página passa de cerca de 750 ms a cerca de 30 ms a desenhar-se.
- **Atalhos de teclado:** `g` + letra para navegar, `n` para adicionar, `f` para a leitura focada e `?` para a lista. Não funcionam enquanto se escreve e podem ser desligados em «Acessibilidade e leitura».
- **Pesquisas guardadas com «novos»:** cada pesquisa guardada mostra quantos documentos foram adicionados desde a última vez; abre só esses e pode marcar a pesquisa como vista.
- **Verificação semanal da integridade** da biblioteca, com aviso no painel inicial se houver problemas (pode ser desligada em Manutenção); **exportação de toda a biblioteca** em BibTeX, RIS ou `.csv`, em que as referências importadas voltam a sair com DOI, volume e páginas.
- **Leitura focada:** na ficha de um documento esconde o menu e os painéis, para ler sem distrações (Esc para sair).
- **Importar referências** em BibTeX (`.bib`) ou RIS (`.ris`), por exemplo do Zotero, Mendeley ou EndNote: cada referência fica uma ficha pesquisável (título, autores, data, fonte, DOI, resumo), com deteção de duplicados. Os PDF das referências não vêm no ficheiro.
- **Filtros por tribunal, relator e ano** (reconhecidos no texto dos acórdãos), colunas da tabela à escolha e **etiquetas com cor**.
- **Ligações oficiais** (Diário da República e EUR-Lex) para os diplomas citados. A aplicação **não** verifica sozinha se um diploma foi revogado (o EUR-Lex bloqueia robôs e o Diário da República é uma página dinâmica): em vez disso, **regista a vigência que a pessoa confirmou**, com a data, e avisa quando passam mais de 6 meses.
- **Pesquisa por significado (opcional):** com um modelo de vetores do Ollama, a pesquisa avançada encontra passagens pelo sentido; o índice cria-se neste computador.
- **Perguntas a uma coleção:** o assistente local responde só com as passagens mais próximas dos documentos da coleção, com fontes numeradas; a pesquisa por significado também cobre excertos e cláusulas.
- **Autor real e «Guardado por»:** o nome gravado no ficheiro só é autor se constar do texto; senão fica em «Detalhes adicionais» (com a data de criação do ficheiro). Sem data no texto aparece «sem data». Aviso de **«quase duplicado»** (texto ≥ 80 % igual) com balão explicativo ao passar o rato, no carregamento e na ficha.
- **Calendário de prazos** (vista de mês com feriados), **exportação da audiência em PDF e Word** e **legenda das categorias no PDF com realces**.
- **Categorias dos realces:** facto, direito, citação e a contestar, com filtro no visualizador e nos excertos.
- **Preparar audiência:** uma página por processo com prazos, documentos recentes, passagens por categoria e decisões, para ecrã inteiro ou impressão.
- **Atalhos nas listas:** `j`/`k`, `x`, `o`, `e`, `s` e Shift + clique na biblioteca.
- **Assistente de IA local (opcional):** resumos e perguntas sobre um documento através do Ollama, só em endereços do próprio computador; desligado por omissão.
- **Realces e desenho no PDF:** além de realçar texto, pode **desenhar à mão livre** (várias cores e espessuras, borracha e «Desfazer traço»); «Descarregar PDF com realces» cria uma cópia com realces, comentários e desenhos (o original não muda). Os desenhos ficam na biblioteca e nas cópias de segurança, mas não vão nos pacotes de partilha. e **verificação de integridade** da biblioteca, com reparações seguras.
- **Atualização automática** (opcional): descarrega o instalador do GitHub, confere o SHA-256 publicado e só o abre depois de a pessoa confirmar e de a aplicação fechar.
- **Citações** (NP 405, APA, OSCOLA), **bibliografia** de uma coleção (imprimir, copiar ou Word) e exportação de referências (CSV, BibTeX, RIS).
- **Partilha** com um colega: pacote `.jurisindex` (documentos, fichas, notas, excertos, texto já lido) importável noutra instalação, sem duplicar.
- **Acessibilidade:** tamanho do texto até 220 %, tipos de letra (Atkinson Hyperlegible, **OpenDyslexic**, Lexend, serifa), temas (automático conforme o Windows, claro, escuro, creme, **alto contraste**), espaçamento de linhas/letras/palavras, largura do texto, botões maiores, ligações sublinhadas, realce de foco, menos animações e **leitura em voz alta**. As preferências aplicam-se também à pré-visualização dos documentos.
- **Segurança dos dados:** lixeira (30 dias), duplicados, **cópia automática incremental** para uma pasta (só copia o novo, guarda 7 versões, verifica), cópia completa em `.zip`, restauro, diagnóstico com registo de erros.

## Dados e cópias de segurança (detalhe)

Tudo fica numa pasta de dados: `jurisindex.db` (SQLite) e `files/` (originais). Use **Manutenção** para criar cópias e guarde-as fora do computador. O restauro nunca apaga a biblioteca atual: move-a para `_antes-do-restauro-…`. A criação/restauro de cópias, a pasta vigiada e a manutenção só são aceites a partir do próprio computador.

## Arquitetura

- **Backend:** Node 22+ / Express, `node:sqlite` com FTS5 (`unicode61 remove_diacritics 2`, BM25 ponderado). `search_meta` (fichas e notas, reescrito ao editar) e `search_pages` (texto integral, **uma linha por página**). Paginação por cursor; vocabulário para correção de gralhas via `fts5vocab`.
- **Tarefas pesadas fora do servidor:** leitura de ficheiros (limites de memória e de tempo) e OCR em *worker threads* com fila e retoma; vigilância de pastas por eventos do sistema.
- **Segurança:** validação por assinatura dos ficheiros, limite contra *zip bombs*, pré-visualizações em *sandbox*, captura web que recusa endereços internos (incluindo redirecionamentos e DNS enganador).
- **Frontend:** SPA em JavaScript puro (módulos ES, sem build), fontes locais.
- **Migração:** bibliotecas de versões anteriores são migradas ao arrancar, depois de uma **cópia automática** da base de dados (pasta `_antes-da-atualizacao`).
- **Armazenamento:** ficheiros iguais guardam-se uma só vez no disco.
- Sem autenticação: uso local. Não exponha `HOST` à rede sem um proxy com autenticação.

## Testes e desempenho

```
npm run seed        # gera ficheiros de exemplo em ./samples (incluindo um PDF digitalizado)
npm test            # testes (API, funcionalidades, unidades, idioma); corre também no GitHub Actions
npm run idioma      # verifica que o texto visível está em português de Portugal
node scripts/bench.js 1500 10    # teste de carga: 1500 PDF de 10 páginas
node scripts/make-scans.js         # gera digitalizações de teste com texto de referência (nítida, inclinada, com ruído, baixa resolução)
npm run bench:ocr -- pasta       # velocidade e exatidão do OCR com digitalizações reais (um .txt com o texto correto ao lado de cada ficheiro)
```

Os testes da interface (`test/ui.test.js`) abrem cada página no Edge ou no Chrome, confirmam que não há erros e correm o axe-core (acessibilidade). Se não houver nenhum browser instalado, são ignorados.

## Língua

Todo o texto da aplicação, da documentação e dos comentários está em português de Portugal. Ficam em inglês apenas o que não é texto para pessoas: nomes de ficheiros, funções e variáveis do código, palavras-chave das ferramentas (npm, GitHub Actions, Inno Setup) e os textos das licenças das fontes de letra incluídas, que são de terceiros. `npm run idioma` e o teste `test/idioma.test.js` impedem que apareçam palavras inglesas ou brasileirismos no texto visível.
