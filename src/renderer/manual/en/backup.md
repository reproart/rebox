# Backups

**Settings → General Settings → Data** saves your chats, settings, My Copilots and your highlights and bookmarks to one file, and brings them back on another computer or after a reinstall.

## Export

1. Tick what to include: *Settings*, *API KEY & License* (keys are written as **plain text**: keep the file private), *Chat History*, *My Copilots*, *Highlights, bookmarks and books* (what you marked in books and documents, your notes on the marks, and the list of opened books with your place in each).
2. With chat history, the box **Attachments and generated images** shows how many files and how much space they take. It is on by default.
3. **Export Selected Data** asks where to save a `.zip` and writes it straight to disk.

When it is done, a card lists what went into the file and **every item that could not be read, with the reason**. If anything is missing you are told, not left to find out later.

What is **not** in a backup: knowledge bases, ZIM libraries, models, and the permissions for folders and commands (Rebox asks for those again).

The `.zip` holds a manifest with a SHA-256 of every part, the data, and the attachments. The book files themselves are not in it: highlights and places are tied to the path of the file, so they show again when the book is at the same path. A file that was damaged or edited later is refused before anything changes.

## Restore

**Import and Restore** takes the `.zip` (or an older `.json` backup from before this format). It first **reads and checks the file without writing anything** and shows what would change: settings, My Copilots, how many chats are new and how many replaced, whether there are highlights and books (these are **added** to yours, nothing of yours is taken away), how many attachments, anything skipped or damaged. Nothing is written until you confirm.

Then:

- what is about to be replaced is saved first;
- attachments are copied, then chats and copilots, and the **settings last**;
- if anything fails half-way, **everything is put back** and the error is shown; Rebox does not restart;
- on success Rebox restarts.

After a restore, **Undo last import** appears. It puts back what the import replaced, even after a restart.

Unknown entries in a file are not written to your profile.

## Automatic copies of settings

Rebox also keeps copies of your **settings and My Copilots** by itself (every few hours, up to 30 days). **Automatic copies of settings**, folded at the end of the page, lists them with what is in each. **Restore** asks in a system window, saves the current settings as a new copy first (so a restore can be undone), then restarts. These copies do **not** contain chats: use Export for those.

## Where the data is

Chats live in the app's own storage, settings in `config.json` in Rebox's data folder, attachments in `chatbox-blobs` next to it. Rebox has its own data folder and does not touch an installed Chatbox.
