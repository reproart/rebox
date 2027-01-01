# Attachments and links

Use **+** next to the input: **Select File**, **Attach Image**, **Attach Link**. You can also drop files on the chat or paste them. At most 20 files, 8 images and 6 links per message; a file in a chat can be up to 50 MB.

## Files

- **Text, code, Markdown, CSV and JSON** are read as they are.
- **PDF** is turned into structured text: real paragraphs, headings (from bookmarks, font sizes or numbered clauses), words split by line breaks joined, running headers and page numbers removed, two-column pages read in order, `[page N]` markers so answers can cite pages, and **tables as Markdown tables**.
- **Word, Excel, PowerPoint and EPUB** are converted to text.
- **Not supported**: archives, audio, video, binary files and Apple iWork (Pages, Keynote): export them to PDF or Office format first.

### Long files

A text file of up to 500 lines goes to the model whole. A longer one is shown to it **cut**: the first 100 lines, and the model reads on with its file tools (`read_file`, `search_file_content`). So that it does not have to page through, a cut file also carries an **outline**: where its parts begin after the preview (Markdown headings, lines like *Chapter 3* or *Глава II*, numbered titles such as *2.1 Methods*, a line of capitals standing alone), each with the offset to read from. A file with fewer than three such places has no outline. A very large file is indexed for retrieval instead (about 256 KB of text and more, when a local embedding model is installed).

### Tables in a PDF

Rebox rebuilds tables from the positions of the text: header, columns (numbers right-aligned), empty cells, cells that wrap onto several lines and two-level headers. When it is **not sure**, it does not pretend: the table is written as plain rows with cells separated by `|` and a note for the model saying that a value may not belong to the column it appears under. A block of numbers that looks like a table that was not recognized gets a note too. Tables that only look like tables because of lines drawn around them, or that go over several pages, may still come out as separate or plain tables: check important numbers against the PDF.

### Scanned PDFs

A PDF without a text layer is recognized page by page by the **OCR model** (Settings → Default Models → OCR Model): any model that can see images, local ones too. Up to 50 pages per attachment in a chat; for bigger scans use a knowledge base with a Vision Model. Blank pages are skipped without asking the model. Without an OCR model, Rebox tells you where to set one.

Every recognized page is **kept on the disk** (by the file's content and the OCR model, for a month, up to 500 MB in total). If the same scan is attached again, re-indexed, or the first run stopped halfway (a network error on page 25 of 40, an app restart), the pages already done are not recognized, or paid for, again. Removing the attachment, or pausing or deleting the file in a knowledge base, **stops** the recognition at once; the pages done stay in the cache. Another OCR model starts afresh.

### Large files

A file over about 256 KB is not pasted into the context. It is **indexed on your computer** and the model searches it with a tool (it needs a model with tool use). This needs the **local embedding model**: install it once in *Settings → Knowledge Base → Local embeddings (offline)*. Without it Rebox says so and sends nothing anywhere.

## Images

If the chat model sees images, the image is sent to it. If it does not, the **OCR model** transcribes the text on the image and describes charts and diagrams, and that text goes to the model. Supported: PNG, JPEG, GIF, WebP, BMP.

## Links

**Attach Link** downloads the page on your computer and gives its text to the model. The model can also open links by itself with the *parse_link* tool when web search is on ([Web search](#web)).

## When something does not work

- *This file type requires a document parser*: check **Chat Settings → Answers → Attached files** at the end of the page. This computer reads the files by default, and there is seldom a reason to change that. MinerU, a cloud service with your token, can be chosen instead; the files are then **uploaded** to it.
- *This model may not be able to read the uploaded document*: the model has no tool use or vision; try another model.
- *Too large*: put the document in a [knowledge base](#knowledge).
