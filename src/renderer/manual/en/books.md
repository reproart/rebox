# Books

Rebox reads **EPUB** books in the reading mode, the same one that is used for the documents of the notes folder (see [Chats and context](#chats)): nothing but the text on the window.

## Open a book

- **Books** is pinned in the sidebar (under **Tasks**, desktop app). Press **Open a book…** and choose an `.epub` file. The books you opened stay in the list, newest first, with the cover and how far you have read; **Remove from the list** (the bin on a card) forgets the book in the list and does not touch the file.
- A book opens **where you stopped**: the place (the chapter and how far down it) is remembered for each book, also between runs. This differs from the reading mode of documents, which is not remembered: a book is long.
- A book with a protection (DRM, such as Kindle or Adobe books) cannot be read, and Rebox says so.

## In the reader

- **Contents** (the list icon): the contents of the book, nested; the current part is marked. A book that has no contents is shown as its chapters.
- **Chapters**: the arrows in the bar, the buttons at the end of the text, or `←` and `→`. The percentage in the bar is how far you are in the whole book, by the length of the chapters.
- **Size of type**, **width** and **Auto** are those of the document reader (A−/A+, `Ctrl/Cmd` with `+`, `-`, `0`; a column or the whole window): one choice for both.
- **Search in the book** (`Ctrl/Cmd+F`): looks through all the chapters; the list shows where each word is, with the words around it; a click goes there and marks the word, `Enter` / `Shift+Enter` move between the marks of the chapter.
- Links inside the book (notes, references, the contents of a page) lead to their places; a link to a site opens in the browser. `Esc` closes the search, then the contents, then the reader.

## A passage of a book: ask about it, or keep it

Select words in the text: a small bar appears with **Ask** and **Note**.

- **Ask** opens a new chat about the book with the passage already quoted in the input and its source under it (*— Title, author, chapter 5: its title*); type the question under it.
- **Note** keeps the passage as a note, quoted, with the same source line. It goes where **Save to notes** goes (the app's notes, or the notes folder when the Notes page shows it).

## Ask the model about a book

**Ask about this book** (on a book's card, and in the reader's bar) opens a new chat that is about the book: a line above the input says so, and a book badge stays in the chat's header. The book's text is **not** put into the chat. The model gets three tools to look in it, so that a long book costs only what it reads:

- **`book_contents`**: the chapters (numbered from 1, with their lengths) and the contents.
- **`search_book`**: the passages that answer a question, found by meaning and by words, each with its chapter number and title. The search by meaning works when the local embedding model is installed (Settings → Knowledge Base); without it the words decide, and the tool says so. The book is indexed on the first search, in memory, and nothing is saved.
- **`read_book`**: a chapter in full, in parts of about 6000 characters (the model continues by itself).

The model is told to answer from what it finds, name the chapter, quote briefly, and say so when the book has nothing on the question. What it reads is sent to the model provider like any message. The book is tied to the chat when the chat starts (so the set of tools does not change in the middle of a talk); the file must stay where it was, and the chat says so when it is gone. Telegram, tasks and the API may read the book too: it only reads.

## What is shown

The text with its headings, lists, quotes, tables and **pictures** (read out of the book; nothing is loaded from the web). The book's own styles, fonts, scripts and forms are not used: the page draws the text in its own type, so that every book reads the same way.

The book is read on this computer and is sent nowhere.
