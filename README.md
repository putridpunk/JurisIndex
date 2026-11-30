# JurisIndex

Biblioteca jurídica digital pessoal: carregue, classifique, pesquise (incluindo o texto integral de PDF/DOCX/DOC/TXT), consulte e reutilize documentos jurídicos.

## Executar

```
npm install
npm start          # http://127.0.0.1:3000
```

Variáveis opcionais: `PORT`, `HOST` (por omissão `127.0.0.1`, apenas local), `JURIS_DATA` (pasta de dados, por omissão `./data`), `JURIS_MAX_MB` (limite por ficheiro, 100).

## Dados e cópias de segurança

Tudo fica em `data/`: `jurisindex.db` (SQLite: metadados + índice de pesquisa) e `files/` (originais). Para fazer cópia de segurança, copie a pasta inteira com a aplicação parada.

## Arquitetura

- **Backend**: Node 22+ / Express, `node:sqlite` com FTS5 (`unicode61 remove_diacritics 2` → pesquisa insensível a maiúsculas e acentos, com prefixos e ranking BM25 ponderado: título > palavras-chave > autor > descrição > conteúdo).
- **Extração de texto**: `pdfjs-dist` (PDF), `mammoth` (DOCX), `word-extractor` (DOC), TXT com deteção UTF-8/Windows-1252.
- **Carregamento em duas fases**: o ficheiro é validado (extensão + assinatura), o texto é extraído e os metadados são *sugeridos*; só ficam guardados depois de o utilizador os confirmar.
- **Frontend**: SPA em JavaScript puro, sem build (`public/`).
- Sem autenticação: pensado para uso local. Não exponha `HOST` à rede sem um proxy com autenticação.

## Testes

```
npm run seed   # gera ficheiros de exemplo em ./samples
npm test
```
