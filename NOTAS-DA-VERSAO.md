# JurisIndex 1.1.6

> Texto para a publicação («release») no GitHub. Anexe o ficheiro `JurisIndex-Setup-1.1.6.exe`.

**A sua biblioteca jurídica no computador.** Guarde acórdãos, pareceres, artigos, contratos e e-mails num só sítio e encontre qualquer coisa em segundos, mesmo uma frase dentro de um PDF com 200 páginas. Funciona só no seu computador: os documentos não saem de lá.

Se algo correr mal, diga-me (veja «Dúvidas e erros» mais abaixo).

## Novidades da 1.1.6

- **Juntar à minha biblioteca.** Em «Manutenção», escolha uma cópia de segurança (um ficheiro .zip ou a pasta das cópias automáticas) e a aplicação acrescenta só o que falta, **sem substituir nada**: documentos, notas, excertos, desenhos, favoritos, coleções e prazos. Os documentos que já tem não se repetem. Serve para quem trabalha em dois computadores. Em bibliotecas grandes mostra o andamento («340 de 2000»); testei com 2000 documentos (245 MB) e demora cerca de 3 minutos, sem bloquear a aplicação.
- **Levar a biblioteca para outro computador.** Há um cartão novo em «Manutenção», um passo no tutorial e perguntas novas na ajuda: criar a cópia, **restaurar** no outro computador se ainda não tem documentos, ou **juntar** se já tem.
- **Restaurar cópias grandes.** Corrigido um defeito: o «Restaurar de um ficheiro .zip» recusava cópias com mais de 100 MB (o limite de um documento). Agora aceita cópias de qualquer tamanho.
- **Ajuda e tutorial atualizados** com o arrastar e largar, o menu que se esconde, o botão «Mais» do leitor de PDF e as cópias entre computadores.

> **Atenção:** quem tem a **1.1.3 ou a 1.1.4** não consegue atualizar pelo botão «Descarregar e instalar» (é esse botão que tem o defeito). Descarregue o instalador desta página, feche a aplicação e execute-o por cima: a biblioteca mantém-se. Quem tem a 1.1.5 pode atualizar pelo botão.

A 1.1.5 corrigiu a atualização automática (o instalador nunca abria), fez a janela lembrar o tamanho e a posição e deixou a barra do leitor de PDF mais compacta. A 1.1.4 trouxe o arrastar e largar em qualquer sítio, o menu da esquerda que se esconde (Ctrl + B), as melhorias de acessibilidade e um instalador mais pequeno. A 1.1.3 trouxe a janela própria (a aplicação deixou de abrir no navegador) e o ecrã «Adicionar documento» em três passos.

Quem já tem a 1.1.x só precisa de executar o novo instalador por cima: a biblioteca mantém-se.

## Como instalar

1. Descarregue **`JurisIndex-Setup-1.1.6.exe`** (em «Assets», no fim desta página) e abra-o com duplo clique.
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

Veja primeiro a página «Ajuda e tutorial», dentro da aplicação. Para relatar um erro, abra um «Issue» neste repositório e indique: a versão (1.1.6), a versão do Windows, o que estava a fazer e o que aconteceu. **Não anexe documentos reais nem dados de clientes.**
