# Golden set for search

Six short documents (English and Russian: an install guide, a refund policy, notes on transformers,
a leave policy, a backup policy, recipes) and 26 questions in `cases.json`. Every question names the
section that has to come back, or says that nothing should (`none`). The questions are of three
kinds: put in the words of the document (`"needs": "words"`), put in other words (`"meaning"`), and
unrelated to any document (`none`).

The documents go through the **real** chunker and the real ranking (BM25 with stems, fusion, the gate,
whole sections), as in a knowledge base. No language model is called.

| Test | What it checks | When |
|---|---|---|
| `src/main/knowledge-base/golden.test.ts` | the words half alone: every `words` question finds its section in the top three, 80% in the first place, an unrelated question finds nothing | always (`pnpm test`) |
| `src/main/knowledge-base/golden-embeddings.test.ts` | words and meaning together, with the built-in embedding model: `words` as above, 80% of the `meaning` questions in the top three, nothing for unrelated questions | when the model is installed; CI job `rag-golden` downloads and caches it |

Run the second one locally:

```bash
RAG_GOLDEN_DOWNLOAD=1 pnpm exec vitest run src/main/knowledge-base/golden-embeddings.test.ts
```

It downloads the model (about 250 MB, checked against its sha256) to a folder in the temp directory
(`RAG_GOLDEN_MODEL_HOME` changes it) and reuses it next time. `RAG_GOLDEN_VERBOSE=1` prints the rank of
every question. Without the model the test is skipped with a line saying so.

## Adding a case

Add the question to `cases.json` (the `section` is the end of the heading path, e.g. `Install › On Linux`).
A `words` question has to use only words that occur in the documents (in any form of the word): that is
the contract of the words half, and `golden.test.ts` shows which word is missing if it fails. When a
change of the chunker or the ranking is meant to move results, change the cases in the same commit.
