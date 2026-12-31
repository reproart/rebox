# Books

Rebox reads **EPUB** books and **PDF** files in the reading mode, the same one that is used for the documents of the notes folder (see [Chats and context](#chats)): nothing but the text on the window.

## Open a book

- **Books** is pinned in the sidebar (under **Tasks**, desktop app). Press **Open a book…** and choose an `.epub` or `.pdf` file. The books you opened stay in the list, newest first, with the cover and how far you have read; **Remove from the list** (the bin on a card) forgets the book in the list and does not touch the file.
- A book opens **where you stopped**: the place (the chapter and how far down it) is remembered for each book, also between runs. This differs from the reading mode of documents, which is not remembered: a book is long.
- **A books folder** (Settings → Chat → *Books folder*): the EPUB books of a folder and of the folders in it are listed on the Books page, under **In the folder**, with their covers (read from each book's package file as the card comes into view; the book itself is not read), a filter by name and a refresh button. The books you read go to **Continue reading** above, with their progress. Rebox only reads the folder.
- A book with a protection (DRM, such as Kindle or Adobe books) cannot be read, and Rebox says so.

## In the reader

- **Contents** (the list icon): the contents of the book, nested; the current part is marked. A book that has no contents is shown as its chapters.
- **Chapters**: the arrows in the bar, the buttons at the end of the text, or `←` and `→`. The percentage in the bar is how far you are in the whole book, by the length of the chapters.
- **Size of type**, **width** and **Auto** are those of the document reader (A−/A+, `Ctrl/Cmd` with `+`, `-`, `0`; a column or the whole window): one choice for both.
- **Search in the book** (`Ctrl/Cmd+F`): looks through all the chapters; the list shows where each word is, with the words around it; a click goes there and marks the word, `Enter` / `Shift+Enter` move between the marks of the chapter.
- **Turning the pages:** a click on the **empty field** beside the text (right field forward, left field back) turns the page like `Page Down` / `Page Up` or `↓` / `↑`, by most of the window's height; two quiet buttons also show in the lower right corner when the pointer is near them. At the end of a chapter a click or `↓` goes on to the next one, and back from its top to the end of the one before (a key held down stops at the end); `←` and `→` go to the chapter before and after. A click on the text, a link or a highlight, the end of a selection and a double click do not turn the page. Switch it off in *Settings → Chat → Turn pages by a click on the empty field* if you want nothing but the text to react (the keys still work: the text area has the focus when the reader opens).
- Links inside the book (notes, references, the contents of a page) lead to their places; a link to a site opens in the browser. `Esc` closes the search, then the contents, then the reader.

## A passage of a book: highlight it, ask about it, or keep it

Select words in the text: a small bar appears with **Highlight**, **Ask** and **Fragment**.

- **Highlight** marks the words in yellow; they are marked again whenever the chapter is opened, also after a restart, and in any size of type. Click a highlight to take it off.
- **Bookmarks:** the bookmark button in the bar (or `Ctrl/Cmd+D`) keeps the place where you are, with the words that stand there. The **bookmarks and highlights** panel (the bookmark icon at the left) lists them all by chapter; a click goes there, the cross takes one off, and **Keep the highlights as a note** makes one note of all the highlights, as quotes under their chapters. A **note on a highlight**: click a highlight and write a note (it is underlined with dots then); notes are shown in the panel, kept in the note made from the highlights, and seen by the model when it may see them (below). They are kept for each book by the path of its file (up to 500 for a book), on this computer, and the book file itself is never changed.

- **Ask** opens a new chat about the book with the passage already quoted in the input and its source under it (*— Title, author, chapter 5: its title*); type the question under it.
- **Fragment** keeps the passage as a note, quoted, with the same source line. It goes where **Save to notes** goes (the app's notes, or the notes folder when the Notes page shows it).

## Ask the model about a book

**Ask about this book** (on a book's card, and in the reader's bar) opens a new chat that is about the book: a line above the input says so, and a book badge stays in the chat's header. A chat that has begun gets a book (or loses it) in **Sources** under the input box. The book's text is **not** put into the chat. The model gets three tools to look in it, so that a long book costs only what it reads:

- **`book_contents`**: the chapters (numbered from 1, with their lengths) and the contents.
- **`search_book`**: the passages that answer a question, found by meaning and by words, each with its chapter number and title. The search by meaning works when the local embedding model is installed (Settings → Knowledge Base); without it the words decide, and the tool says so. The book is indexed on the first search, in memory, and nothing is saved.
- **`read_book`**: a chapter in full, in parts of about 6000 characters (the model continues by itself).

**Highlights for the model** (off by default: Settings → Chat → *Let the model see my highlights*): then the chat about a book has a fourth tool, **`book_highlights`**. It gives your highlights in the order of the chapters, each **with the text around it** (about 600 characters on each side, the model can ask for more) with the highlighted words between `[[` and `]]`, highlights close to one another as one passage, your notes on them, and your bookmarks. They show the model what matters to you, so it sees the whole picture and not a cut-out line. What it reads is sent to the model provider like any message.

The model is told to answer from what it finds, name the chapter, quote briefly, and say so when the book has nothing on the question. What it reads is sent to the model provider like any message. The book is tied to the chat when the chat starts (so the set of tools does not change in the middle of a talk); the file must stay where it was, and the chat says so when it is gone. Telegram, tasks and the API may read the book too: it only reads.

## PDF

A PDF is read as **text**, not as pictures of its pages: Rebox takes the text out of the file (headings, paragraphs and tables kept as far as the layout allows) and cuts it into chapters at its headings, or into groups of ten pages when it has none; a quiet *— 12 —* line marks where each page begins, and the model's search and reading give the page marks too, so it can say what page something is on. Everything else works as for an EPUB: contents, search, size and width, highlights and bookmarks, the model's tools. What a text view cannot show: the page layout, figures, formulas set as pictures. A **scanned PDF** (pages that are only images) and a PDF with a **password** cannot be read here, and Rebox says so (a scan can be attached to a chat, where an OCR model recognizes its pages). A big PDF takes a few seconds to open.

## What is shown

The text with its headings, lists, quotes, tables and **pictures** (read out of the book; nothing is loaded from the web). The book's own styles, fonts, scripts and forms are not used: the page draws the text in its own type, so that every book reads the same way.

The book is read on this computer and is sent nowhere.
