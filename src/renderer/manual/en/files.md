# Files: the model works with your folders

The built-in **Files** server lets the model list, read and search files in folders you choose, and, if you allow it, create and edit them. Nothing to install; it works offline.

## Set it up

1. **Sources** under the input box **→ Folders → Add a folder** (or Settings → Tools (MCP) → Files) and pick a folder with the system dialog. You can add several.
   **The same card opens from the folder icon at the bottom of the left panel** (a dot on it means Files are on; hover to see the folders), so changing the folder takes a click, not a trip to the settings. A folder you take off goes to **Recent folders** in that card: one click shares it again. Each folder has two small buttons: **Open in Visual Studio Code** (it needs VS Code installed; Rebox uses the `vscode://` link, so the `code` command need not be in PATH) and **Show in the file manager**. They open only folders that are shared here.
2. The server turns on by itself when the first folder is added. Remove the last folder and it turns off.
3. **Allow changes** lets the model create and edit files, create folders and move files. It is on by default but **every change asks for your confirmation**, and Rebox asks once more in a system window when you first let it change files in a folder. Turn it off for read-only work.

The model cannot step outside the folders you shared: `..`, links that lead elsewhere and other absolute paths are refused. If a path is outside, it tells the model to ask you to share the folder.

## What the model can do

| Tool | What for |
|---|---|
| `list_folders`, `list_directory` | see the shared folders and what is in them |
| `read_file` | read a file as text; long files come in pages (`offset`, `limit`) |
| `search_files` | find files by name or glob (`*.md`), or by content, with matching lines and their numbers; regular expressions (`TODO|FIXME`); a long result comes in pages (the end says how many files there are and the `offset` of the next page), `names_only` lists just the files |
| `get_file_info` | size, dates, SHA-256 and the **real** type read from the first bytes (a `.pdf` that is really HTML is flagged) |
| `find_duplicates` | identical files (same size, then same SHA-256) and empty files |
| `compare` | a line diff of two files, or what is only in one of two folders and what differs |
| `run_script` | a small JavaScript to process files: parse CSV or JSON, count, filter, convert, write a result file; runs in a sandbox with no access to anything but the shared folders, stops after 10 s or 64 MB |
| `write_file`, `edit_file`, `create_directory`, `move_file` | changes (only with *Allow changes*) |
| `delete_file` | delete **one file** (not a folder, not a shared folder itself); the whole file is kept, so it can be put back (only with *Allow changes*) |

PDF, Word, Excel, PowerPoint and EPUB are read as text (a scanned PDF page is recognized if an OCR model is set), and an **image** is read through the OCR model: its text, tables as tables, and a short description of a chart or diagram. A ZIP archive is listed; pass `entry` to read a file inside it.

## See the change first, and undo it

When the model wants to write a file, the confirmation shows a **diff**: removed lines in red, added in green, with line numbers. A new file is shown as all new lines. An edit that would fail says so before you allow it.

Before the model replaces, edits, moves or deletes a file, Rebox keeps what was there. This includes the files a **script** (`run_script`) writes: each changed file gets its own copy, and the card offers **Revert N changes** for all of them at once (a script that failed half way is covered too). The tool card has **Revert change**: one click puts the file back exactly as it was (a file the model created is removed, a moved one returns, a deleted one comes back; a deleted file is not restored over a new file of the same name). If the file changed after the tool call, Rebox will not overwrite it. Saved copies are kept for 30 days, up to 500 MB. When you revert, the model is told in the following requests so it does not assume its edit is still there.

## Tips

- Ask for what you want done, not for tools: "go through the contracts folder and list every one that expires in 2027".
- For many files at once the model can hand the work to the **agent** ([Agent and expert](#agent)), which keeps the chat's context small.
- For fast search by words across a lot of notes, turn on **Docs** ([Shell and Docs](#shell-docs)).
