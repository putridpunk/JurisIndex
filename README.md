# JurisIndex

Biblioteca jurídica digital pessoal: carregue, classifique, pesquise (incluindo o texto integral de PDF/DOCX/DOC/TXT), consulte e reutilize documentos jurídicos.

## Executar

```
npm install
npm start          # http://127.0.0.1:3000
```

Variáveis opcionais: `PORT`, `HOST` (por omissão `127.0.0.1`, apenas local), `JURIS_DATA` (pasta de dados, por omissão `./data`), `JURIS_MAX_MB` (limite por ficheiro, 100).

## O que faz

- **Documentos:** carregar um a um (com revisão dos metadados sugeridos), em lote, ou importar pastas inteiras; pasta vigiada que importa sozinha; visualizar, descarregar, imprimir, substituir.
- **Pesquisa:** título, autor, palavras-chave, natureza, descrição, notas e texto integral; ignora maiúsculas e acentos, aceita singular/plural, frases entre aspas e filtros combinados. Os resultados indicam a **página** do PDF onde o texto aparece e a ficha mostra todas as páginas com ocorrências.
- **OCR:** PDF digitalizados são lidos por OCR (português) em segundo plano e passam a ser pesquisáveis.
- **Organização:** categorias, etiquetas, palavras-chave, coleções (por processo/tema), favoritos, notas privadas, pesquisas guardadas e histórico, gestão de vocabulário.
- **Jurídico:** reconhece diplomas (Decreto-Lei, Lei, Portaria, Regulamento…), números de processo e ECLI, e liga acórdãos e pareceres aos diplomas que citam e que existem na biblioteca. É heurístico: confirme sempre no documento.
- **Citações** (NP 405, APA, OSCOLA) e exportação de referências (CSV, BibTeX, RIS).
- **Segurança dos dados:** lixeira (30 dias), deteção de duplicados, cópia de segurança e restauro com um clique.

## Dados e cópias de segurança

Tudo fica em `data/`: `jurisindex.db` (SQLite: metadados e índices) e `files/` (originais). Use **Manutenção → Criar cópia de segurança** (gera um `.zip` com tudo) e guarde-a fora do computador. O restauro não apaga a biblioteca atual: move-a para `data/_antes-do-restauro-…`.

A criação/restauro de cópias, a pasta vigiada e a manutenção só são aceites a partir do próprio computador.

## Arquitetura

- **Backend:** Node 22+ / Express, `node:sqlite` com FTS5 (`unicode61 remove_diacritics 2`, BM25 ponderado). Dois índices: `search_meta` (fichas e notas, pequeno, reescrito ao editar) e `search_pages` (texto integral, **uma linha por página**, nunca reescrito ao editar uma ficha).
- **Tarefas pesadas fora do servidor:** leitura de PDF/Word numa *worker thread* e OCR (`tesseract.js` + dados em português, `@napi-rs/canvas` para desenhar as páginas) noutra, com fila e retoma após reinício.
- **Extração:** `pdfjs-dist` (PDF), `mammoth` (DOCX), `word-extractor` (DOC), TXT com deteção UTF-8/Windows-1252.
- **Carregamento em duas fases:** validação (extensão + assinatura), extração, sugestão de metadados e só depois guarda, após confirmação.
- **Frontend:** SPA em JavaScript puro (módulos ES, sem build) em `public/`, com Inter e Lora incluídas localmente.
- **Migração:** bibliotecas criadas por versões anteriores são migradas automaticamente ao arrancar. Use **Manutenção → Reanalisar PDF** para recuperar os números de página.
- Sem autenticação: pensado para uso local. Não exponha `HOST` à rede sem um proxy com autenticação.

## Testes e desempenho

```
npm run seed        # gera ficheiros de exemplo em ./samples (incluindo um PDF digitalizado)
npm test
node scripts/bench.js 1500 10    # teste de carga: 1500 PDF de 10 páginas
```
