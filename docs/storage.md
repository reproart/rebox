# Where Rebox keeps its data

Everything is in the app's data folder (Electron's `userData`: `~/.config/rebox` on Linux, `~/Library/Application Support/rebox` on macOS, `%APPDATA%\rebox` on Windows). Some names still say *chatbox*: they come from the project Rebox was forked from, and renaming them would lose people's data.

| What | Where | Code |
|---|---|---|
| Settings, `configs`, `configVersion` | `config.json` | [store-node.ts](../src/main/store-node.ts) |
| Chats, notes, copilots, tasks, bookmarks and the rest of the window's keys | IndexedDB, `chatboxstore` | [desktop_platform.ts](../src/renderer/platform/desktop_platform.ts), key names in [StoreStorage.ts](../src/renderer/storage/StoreStorage.ts) |
| The list of chats | IndexedDB, `chatbox-session-meta` | [SessionMetaStorage.ts](../src/renderer/storage/SessionMetaStorage.ts) |
| Generated pictures (their records) | IndexedDB, `chatbox-image-generation` | [ImageGenerationStorage.ts](../src/renderer/storage/ImageGenerationStorage.ts) |
| Attachments, pictures, parsed links ("blobs") | files in `chatbox-blobs/` | `getStoreBlob` / `setStoreBlob` in [store-node.ts](../src/main/store-node.ts) |
| Knowledge bases | SQLite (libsql), `chatbox-databases/chatbox_kb.db` | [knowledge-base/db.ts](../src/main/knowledge-base/db.ts) |
| Index of large attachments | SQLite, `chatbox-databases/chatbox_session_rag*.db` | [session-attachment-rag/db.ts](../src/main/session-attachment-rag/db.ts) |
| Trusted MCP commands and folders | `mcp-trust.json`, written by the main process only | [mcp-trust.ts](../src/main/mcp/mcp-trust.ts) |
| Copies for reverting file changes | `files-undo/` | [files-undo.ts](../src/main/mcp/files-undo.ts) |
| Recognized pages of scans | `ocr-cache/` | [ocr-cache.ts](../src/main/pdf/ocr-cache.ts) |
| Embedding and speech models | `models/` | [local-embeddings](../src/main/local-embeddings), [voice](../src/main/voice) |

## Settings

- The file is readable by its owner only. Keys and tokens in it are encrypted with the system's keychain where there is one ([secure-settings.ts](../src/main/secure-settings.ts)); on Linux without a keyring they stay plain, and the settings say so.
- The file is copied to `config-backup-<time>.json` at most every ten minutes. One copy an hour is kept for today and yesterday, one a day for thirty days. A broken `config.json` is replaced by the newest good copy at start.
- **An absent setting means "not chosen yet"**, and some code depends on it (`notesForModel`, `newChatsWebSearch`). Do not write a default into the file only to have it there.

## Writing from the window

`storage.setItem` waits half a second (two at most) and writes the last value; `setItemNow` writes at once. A chat is stored as one value under `session:<id>`. A value goes through JSON on its way, so functions and `undefined` fields are lost.

## Changing the format

`CurrentVersion` in [migration.ts](../src/renderer/stores/migration.ts) is the version of the data. To change the format: raise it, add `migrate_N_to_N+1` to the list, and cover it in `migration.test.ts`. The steps run one after another from the version found, so an old profile, or an old backup that is imported, goes through all of them. A new optional field needs no step.

The same file has code for mobile storage. Rebox has no mobile build; do not extend it.

## Backup

Settings → General → Backup writes a zip with chats, notes, copilots, settings and blobs ([backup](../src/main/backup), [shared/backup.ts](../src/shared/backup.ts)). Knowledge bases, indexes and models are not in it. A new kind of data that the user would miss belongs there too.
