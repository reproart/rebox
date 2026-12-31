# Search in documents: knowledge bases and large attachments

There are two indexes, both in the main process, both on libsql. They share the ranking and keep their own tables and workers; joining them was considered and put off (see "Не делать" in [TODO.md](../TODO.md)).

| | Knowledge base | Large attachment |
|---|---|---|
| Code | [knowledge-base](../src/main/knowledge-base) | [session-attachment-rag](../src/main/session-attachment-rag) |
| What gets in | files the user adds, folders kept up to date | a file attached to a message that is over 256 KB |
| Embedding model | chosen for the base | the local one only |
| Tools for the model | [knowledge-base.ts](../src/renderer/packages/model-calls/toolsets/knowledge-base.ts) | [session-attachment-rag.ts](../src/renderer/packages/model-calls/toolsets/session-attachment-rag.ts) |

A smaller attachment is not indexed. Up to 500 lines it goes into the message whole; a longer one goes as its first 100 lines, an outline and the tools to read the rest ([context/builder.ts](../src/shared/context/builder.ts)).

## How a file gets into a knowledge base

1. The file is recorded in `kb_file` and waits; a worker takes the files one by one ([file-loaders.ts](../src/main/knowledge-base/file-loaders.ts)).
2. A parser gives text with headings: the local one ([parsers](../src/main/knowledge-base/parsers), PDF tables and scans in [pdf](../src/main/pdf)) or MinerU, a cloud service the user has to choose.
3. [chunker.ts](../src/main/knowledge-base/chunker.ts) cuts it by headings into pieces of about 800 characters. Each piece knows its section.
4. The pieces are embedded and written. On indexing again, the new vectors are written beside the old ones and take their place in one step ([vector-swap.ts](../src/main/knowledge-base/vector-swap.ts)), so search never finds an empty base.

Folders are followed by [source-sync.ts](../src/main/knowledge-base/source-sync.ts) and [source-watch.ts](../src/main/knowledge-base/source-watch.ts).

## How a search works

[hybrid-search.ts](../src/main/knowledge-base/hybrid-search.ts): closeness of meaning and BM25 over words, joined by rank. Rank gives the order only; whether a piece is relevant at all is decided by absolute signals, so a question the documents do not cover returns nothing. A find is widened to its whole section when that fits. With a rerank model chosen, the finds are ordered again by it; if it fails, the order stays and the log says so.

## Checking a change

The golden set ([eval/rag-golden](../eval/rag-golden/README.md)) has Russian and English documents and questions with the passage expected. The part by words runs with the ordinary tests, the part with embeddings in the CI job `rag-golden`.
