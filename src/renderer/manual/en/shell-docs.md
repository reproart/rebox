# Shell and Docs

## Shell: commands and Python on your computer

The built-in **Shell** server lets the model run shell commands (`run_command`) and Python (`run_python`) with **your** rights: git, tests, unzip, checksums, data scripts. It is **off by default**.

- Turning it on asks once, in a system window.
- **Every run is shown to you first**, in a separate system window, with the command and the folder. Nothing runs until you click **Run**.
- A run stops after 60 s by default (the model can ask for up to 10 minutes) or when you press Stop. Long output is cut and the model can read the rest.
- The window has a third button, **Run without asking**. From then on commands run without being shown. To go back: **Settings → Tools (MCP) → Shell → Ask before every command**. Turning the questions off there is confirmed once more in a system window, so nothing in the app's pages can switch them off by itself.

Be careful with *Run without asking*: the model can then do anything you can do in a terminal.

The folder for a command is the first folder you shared with Files, or your home folder.

## Docs: fast search in notes and documents

**Docs** gives the model a ranked search and section-by-section reading of the **notes and documentation in the folders you shared with Files**. It is read-only and needs no indexing step.

- Turn it on in **Settings → Tools (MCP) → Docs** (it asks for a folder first if there is none).
- It reads Markdown and text files (`.md`, `.markdown`, `.txt`, `.rst`, `.adoc`, `.org`); hidden folders, `node_modules`, links out of the folder, files over 2 MB and anything over 5000 files are skipped.
- Tools: `docs_search` (the best passages, each with its file and heading), `docs_read` (a file, or one section by its heading) and `docs_files` (what is indexed).
- The index follows your files: a change shows up within a few seconds.
- **By words and by meaning.** With the local embedding model installed (**Settings → Knowledge Base**) the search compares the meaning too and finds a passage that says the thing in other words; it all happens on this computer, and the first search of a big folder takes a few seconds. Without the model only the words are compared.
- The word search weighs path and heading words more than body words, ranks higher a passage that defines a name from your question (a setting, a function), and matches word forms in Russian and English.

### Docs or a knowledge base?

| | Docs | Knowledge base |
|---|---|---|
| Setup | none (uses the Files folders) | models, indexing |
| Search | keywords, exact names; meaning with the local model | meaning + keywords |
| Formats | Markdown and text | PDF, Word, Excel, PowerPoint, EPUB, text, images |
| Cost | free, instant | embeddings take time (and money with a cloud model) |

For a vault of notes or docs of a project, Docs is usually enough. For PDFs, contracts and large archives, use a [knowledge base](#knowledge).
