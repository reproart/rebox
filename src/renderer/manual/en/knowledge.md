# Knowledge bases

A knowledge base is a set of your documents that Rebox has split into pieces and indexed, so the model can find the right passage instead of reading everything. Use it for PDFs, contracts, manuals, archives of notes: anything too big for a chat attachment.

## Offline search: local embeddings

An index needs an **embedding model**. You can use one from a provider (Settings → Model Provider → add an embedding model) or the built-in offline one:

1. **Settings → Knowledge Base → Local embeddings (offline) → Download**. It is a multilingual model (about 530 MB once, 256 MB on disk). The file is taken from a fixed version on Hugging Face and checked against its SHA-256. You can also point Rebox at a folder that already has the model.
2. Choose **Local (offline)** as the embedding model of a knowledge base.

No key, no internet afterwards. The same model indexes large chat attachments.

The model reads a text the way its authors' library does (same word splitting, only the first 512 tokens of a piece), so the search finds what it should. After an update that changes this, Rebox **re-indexes everything the model made** by itself (knowledge-base files and large attachments; a file stays searchable on its old vectors until the new ones are ready). An install from before the update fetches one small extra file (2 MB) the first time it is used.

## Create a knowledge base

**Settings → Knowledge Base → Create Knowledge Base**:

- **Name**.
- **Embedding Model**: required.
- **Rerank Model** (optional): re-orders the best results for accuracy.
- **Vision Model** (optional): lets the base recognize scanned PDFs and images.
- **Document Parser**: *Local* (built in, free, the default) or MinerU (a cloud service with your token: the documents are **uploaded** to it).

**Add File** takes PDF, Word, Excel, PowerPoint, EPUB, RTF, CSV, Markdown and text (and images, if a Vision Model is set), up to 50 MB each. The list shows progress for each file; failed files can be retried, indexing can be paused and resumed.

## How search works

Documents are split by **headings** into small pieces, and each piece remembers its section. Search combines **meaning** (embeddings) with **exact words** (with Russian and English word forms), and gives back **whole sections**, not stray fragments. Word forms are handled for Russian and English only; in other languages the exact words and the meaning still work, so ask with the words the document uses. If nothing is relevant, the model is told so rather than getting the nearest unrelated text. The model can also open a document's **outline** and read it **section by section**, which suits long documents.

## Use it in a chat

The **Sources** button (a stack) under the input box holds everything the model may look in:

- **In this chat:** *Internet*, *Knowledge bases*, *Libraries (ZIM)* and *Book*. Another chat has its own choice.
- **In all chats:** *Folders* ([Files](#files)) and *Fragments and notes* ([Chats](#chats)). These settings are shared.

The switch in the row *Folders* turns them all off at once; the list of folders is kept. The Docs server goes off with them, as it reads the same folders. The model is told of it with the very next message.

The icons next to the button show what is on. If the system asked about a folder and you said no, the folders say *no access*; **Allow reading only** opens them without the right to change files.

**New base from files…** in the *Knowledge bases* line makes a base without the settings: choose the files, correct the name, and the base is on in this chat at once (its files are read in the background). If the offline model is not downloaded yet, the window offers to download it or to choose a provider's model; in the second case the text of the files is sent to that provider.

Under *Knowledge bases* tick one or several bases (ZIM libraries have a line of their own). The menu stays open; a click on a ticked one takes it off. A chat remembers its bases and libraries after a restart too. The model searches them and says which document the answer comes from.

With several knowledge bases the model's search looks in all of them at once and each result says which one it is from (a few best results of each, so one large knowledge base does not crowd out the others); the model can also search one by name, and it reads a file from the knowledge base the result names. The model sees the list of files of every attached knowledge base, so each costs a little of the context: attach what the question needs.

## Where the model has it from

When an answer rests on a knowledge base, a small **source number** stands next to the statement, and a line under the answer names the documents.

- **Press the number**: the document opens beside the chat at that very place. The part the model read is set off, and in it the sentence nearest to the statement is marked. The arrows lead to the other sources of the answer; **Open the file** opens the document in its own program (at its beginning: a base does not keep page numbers).
- The number shows **what the model refers to**, and does not prove that it understood it: that is what the one click is for. A number in brackets that was not among what was found does not become a link.
- When the model gives no numbers (small models forget them), the line under the answer says **The model read: …**, without tying it to the statements.
- When the document has changed since, or is no longer in the base, you see what the model read, with a note about it.
- When you copy an answer, save it as a fragment or a file, or it is sent to Telegram, the text gets a list of its sources.

## Connected folders: a knowledge base that follows your files

In a knowledge base, the **Folders** block connects a folder (a vault of notes, an archive of contracts). **Add folder**:

1. Pick the folder in the system dialog. Rebox shows how many files and how much data it found and asks before indexing anything, because **every file goes through the embedding model**: it takes time, and costs money with a cloud model.
2. The files are indexed. Hidden folders, `node_modules` and links are skipped; at most 5000 files per folder; files over 50 MB are listed as failed.

**Keeping it current**

- **Update** compares the folder with the base: new files are added; a changed file is indexed again (only files whose time or size changed are even read); a renamed or moved file keeps its index; a deleted file leaves the base.
- **Update automatically** (on by default): about 20 seconds after start, and whenever you open the knowledge base, for folders last updated more than 10 minutes ago.
- **Watch for changes** (off by default): while Rebox runs, a folder is updated a minute after its last change; if it never stays quiet, at most ten minutes after the first change and never more often than every two minutes. Hidden files and kinds the base does not take are ignored. Where the system cannot watch (a limit on Linux), the card says so and the folder is checked every few minutes.
- A **changed file stays searchable with its old content** until the new one is ready, then switches in one step.

**Safety**

- A folder that cannot be read (an unplugged disk, a renamed folder) changes nothing.
- Nothing is removed after an incomplete scan. If many files seem to have disappeared at once, Rebox asks: *Remove them from the knowledge base?*
- A file you delete from the base by hand stays out at the next update (**Bring them back** undoes that).
- **Disconnect** lets you keep the folder's files in the base or delete them.
- Files that come from a folder have a folder icon in the document list.

## ZIM libraries: offline Wikipedia and more

**Settings → Knowledge Base → ZIM libraries → Add ZIM files…** adds `.zim` files from [library.kiwix.org](https://library.kiwix.org) (Wikipedia, MedlinePlus, DevDocs, Stack Exchange…). Rebox downloads the small *kiwix-serve* helper once (about 20 MB) and searches the files with their own full-text index: nothing to embed, even for a whole Wikipedia. Attach a library to a chat from the book menu; the model searches it, reads the right section of a long article and names the article. A file without a full-text index can only be searched by article title.

## Limits

- Knowledge bases do not work on **Windows on ARM** (no database build). Use the x64 installer there.
- Knowledge bases, ZIM libraries and models are **not** part of a backup.
