# JurisIndex 1.1.3

> Texto para a publicação («release») no GitHub. Anexe o ficheiro `JurisIndex-Setup-1.1.3.exe`.

**A sua biblioteca jurídica no computador.** Guarde acórdãos, pareceres, artigos, contratos e e-mails num só sítio e encontre qualquer coisa em segundos, mesmo uma frase dentro de um PDF com 200 páginas. Funciona só no seu computador: os documentos não saem de lá.

Se algo correr mal, diga-me (veja «Dúvidas e erros» mais abaixo).

## Novidades da 1.1.3

- **Aplicação com janela própria.** O JurisIndex deixa de abrir no navegador e passa a ser uma aplicação independente, com a sua janela, o seu ícone na barra de tarefas e o seu atalho, como qualquer outro programa. Fechar a janela fecha a aplicação (e avisa se ainda houver leituras de OCR por acabar). O botão «Fechar o JurisIndex» deixou de ser preciso e foi retirado. O instalador fica maior (cerca de 150 MB) porque traz a própria janela.
- **«Adicionar documento» em três passos.** Os passos «Escolha os ficheiros», «Reveja os dados sugeridos» e «Guarde na biblioteca» são agora secções que se abrem e fecham. No último há um retângulo por ficheiro, com os dados básicos sugeridos, e o botão «Alterar detalhes» abre um pop-up desse ficheiro com todos os campos.
- **Avisa quando há uma versão nova.** Se ativar «Permitir a verificação de novas versões» em «Manutenção», a aplicação verifica ao abrir e mostra o aviso no painel inicial, com o botão «Descarregar e instalar». Continua desligado por omissão.
- **Manutenção mais arrumada.** As caixas encaixam-se sem buracos e os botões já não saem das caixas, mesmo em janelas estreitas.
- **Mais fácil de ler.** As perguntas frequentes têm um aspeto mais calmo, e os botões «Ajuda e tutorial» e «Acessibilidade e leitura» ficaram maiores e juntos no fundo do menu.
- **Arrastar e largar em qualquer sítio.** Pode arrastar ficheiros ou pastas inteiras para qualquer página da janela: aparece um aviso e, ao largar, abre-se «Adicionar documento» já com eles.
- **Acessibilidade mais prática.** Clicar fora da caixa guarda e fecha-a; mudar de cores faz uma onda a partir do botão que carregou; as escolhas ficam guardadas na própria biblioteca e mantêm-se sempre que fechar e voltar a abrir a aplicação.
- **Menu que se esconde.** Um botão pequeno ao lado da pesquisa (ou Ctrl + B) esconde o menu da esquerda e volta a mostrá-lo; a escolha fica guardada. O botão «Painel» foi retirado: o nome «JurisIndex», no topo do menu, leva à página inicial.
- **Interruptores na acessibilidade.** As opções com duas alternativas (botões maiores, reduzir animações, atalhos, etc.) são agora interruptores de ligar e desligar, e todas as mudanças de preferências têm uma transição suave.
- **Tutorial com exemplo.** O passo «Rever e guardar» mostra agora um desenho do que vai ver depois de escolher um ficheiro.
- **Mais animações e ecrãs mais arrumados.** Pequenos movimentos ao carregar nos botões, ao abrir os passos e ao mostrar avisos (desligam-se com «Reduzir animações»), e correções de espaçamento no mapa de citações, na preparação de audiência e no diagnóstico.
- **Correção na pesquisa de palavras-chave.** O filtro da página «Palavras-chave e categorias» não escondia nada e agora funciona, sem distinguir acentos nem maiúsculas.

Quem já tem a 1.1.x só precisa de executar o novo instalador por cima: a biblioteca mantém-se. A 1.1.2 trouxe a leitura de digitalizações (OCR) muito mais rápida, o progresso página a página e a importação mais rápida.

## Como instalar

1. Descarregue **`JurisIndex-Setup-1.1.3.exe`** (em «Assets», no fim desta página) e abra-o com duplo clique.
2. Se o Windows mostrar **«O Windows protegeu o seu computador»**, carregue em **«Mais informações»** e depois em **«Executar mesmo assim»**. Acontece porque o instalador ainda não tem assinatura digital paga; não significa que haja um problema.
3. Leia a licença, carregue em «Aceito» e siga os passos. Não pede palavra-passe de administrador.
4. No fim a aplicação abre na sua própria janela (não usa o navegador). Nas vezes seguintes, abra o «JurisIndex» no menu Iniciar.

Requisitos: Windows 10 ou 11 de 64 bits, cerca de 700 MB livres (mais o espaço dos seus documentos). Não precisa de instalar mais nada: o instalador já traz tudo.

## Como desinstalar

Use **«Aplicações e funcionalidades»** do Windows (em «Definições»), o atalho «Desinstalar o JurisIndex» do menu Iniciar ou o ficheiro `unins000.exe` da pasta da aplicação.

- Tem de ter a aplicação **fechada**. Se estiver aberta, o desinstalador pára e avisa-o, sem apagar nada.
- A desinstalação remove **tudo** o que pertence ao JurisIndex: os ficheiros da aplicação, os atalhos, o aviso diário de prazos, a cache do OCR e **a biblioteca** (documentos, fichas, notas e excertos). Antes de apagar, pede confirmação.
- As cópias de segurança que guardou noutras pastas **não** são apagadas.
- Faça uma cópia de segurança em «Manutenção» antes de desinstalar, se quiser guardar a biblioteca.

## O que faz

- Guarda PDF, Word, e-mails (`.eml` e `.msg`, com os anexos), páginas da internet e fotografias de páginas.
- Pesquisa no título, nas notas e **dentro do texto** de cada ficheiro, e mostra a página onde o texto aparece.
- Lê digitalizações por OCR (português, inglês, francês e espanhol) e ajuda a rever as leituras fracas.
- Reconhece diplomas, números de processo e tipos de peça processual; junta as peças de um processo por ordem de data.
- Sublinha e anota passagens (excertos), com a página e a citação certas.
- Calcula prazos (dias úteis, feriados, férias judiciais) e avisa no ecrã inicial.
- Prepara uma audiência e exporta para PDF e Word; exporta a bibliografia (BibTeX e RIS).
- Assistente opcional (com o programa gratuito Ollama), desligado por omissão.

## Limites que deve conhecer

- **Não tem bloqueio por palavra-passe e a biblioteca não é cifrada.** Quem entrar na sua conta do Windows, ou ficar com o disco, consegue abri-la. As cópias de segurança também não são cifradas. Se tem documentos sensíveis, use uma palavra-passe forte no Windows, bloqueie o ecrã e ative o BitLocker.
- O instalador **não está assinado**, por isso o Windows mostra o aviso descrito acima.
- O OCR pode enganar-se: confirme sempre no documento original. O assistente (se o ligar) também pode errar.
- A aplicação é uma ajuda e **não substitui a consulta das fontes oficiais**: confirme prazos e a vigência dos diplomas.
- Foi testada num número limitado de computadores. Se algo falhar, quero saber.

## Licença

**Uso livre, mas não comercial**, ao abrigo da licença [PolyForm Noncommercial 1.0.0](LICENSE). Pode usar, estudar e modificar o programa para uso pessoal, estudo e investigação; instituições de ensino, organizações de caridade e organismos públicos podem usá-lo livremente. **Não pode ser usado para fins comerciais** (por exemplo, trabalho remunerado numa empresa ou num escritório) nem vendido. O programa é fornecido «tal como está», sem garantias.

## Dúvidas e erros

Veja primeiro a página «Ajuda e tutorial», dentro da aplicação. Para relatar um erro, abra um «Issue» neste repositório e indique: a versão (1.1.3), a versão do Windows, o que estava a fazer e o que aconteceu. **Não anexe documentos reais nem dados de clientes.**
