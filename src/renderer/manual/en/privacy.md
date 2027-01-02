# Privacy and network

Your chats go only to the **model providers, search engines and MCP servers you set up yourself**. Rebox has no telemetry (no analytics, no error reporting), and does not call the servers of the Chatbox project it was forked from.

## What Rebox does on its own

| When | Where | Why | How to turn it off |
|---|---|---|---|
| Once a day | `api.github.com` (this project's releases) | check for a new version; downloading is up to you | Settings → General Settings → Work and network: automatic updates, or *Background network requests* |
| At start, if the cached copy is over a week old | `models.dev` | model catalog: context windows, capabilities, prices | *Background network requests* (the built-in copy is used; *Fetch* in a provider still refreshes it) |
| When you press **Translate** on an error in a chat | Microsoft Edge translator (fallback: Google) | the error text is translated; the text goes with the request | don't press Translate |
| When you preview an HTML artifact | `cdn.tailwindcss.com` | the stylesheet script for that page | don't preview HTML artifacts |
| When you choose MinerU as the document parser | `mineru.net` | documents are parsed there, so they are uploaded | keep the local parser (default) |
| When you press **Deploy** on an HTML artifact | `mcp.edgeone.site` | publishes the page; the HTML is sent | don't press Deploy |
| When the model reads a link | the site itself | downloaded directly from your computer, public sites only | Web Search → Read webpages; or turn web search off |
| When you download the speech model for voice input | `huggingface.co` | Whisper and a voice-activity model (fixed versions, SHA-256 checked); the recording itself never leaves the computer | don't download it, and don't use the microphone button |
| When you install the local embedding model | `huggingface.co` | the model (fixed version, SHA-256 checked) | don't install it, or pick a folder that has it |
| When you install ZIM support | `download.kiwix.org` | the kiwix-serve helper | don't use ZIM libraries |
| While a Telegram bot is connected | `api.telegram.org` | the messages you write to the bot and its answers pass through Telegram; the bot is polled all the time | Settings → Telegram → Disconnect, or *Background network requests* |

## What stays on your computer

- Chats, settings, attachments, knowledge bases, and indexes.
- **API keys** (providers, web search services, the MinerU token, and the environment and headers of MCP servers) are kept in the settings file **encrypted with the system's secret storage**: the macOS Keychain, your Windows account (DPAPI), or the Linux keyring (GNOME Keyring, KWallet). **Settings → General Settings → Data → API key storage** says whether this is in effect. Where there is no keyring (Linux without one), the keys are kept as they are, in a file only your user can read. The app uses the keys in the clear while it runs, so this protects the file on disk (a copy of it, a backup, a stolen disk), not a running app. A key that cannot be decrypted (the keyring was replaced, or access was refused) is left in the file untouched and you enter it again. Keys are written to a backup only if you tick *API KEY & License*.
- Large attachments are indexed **only with the local embedding model**; without it Rebox says so instead of sending them anywhere.
- Logs do not keep MCP tool arguments, results or the environment values of MCP servers.

## What the model can reach

The model can only do what the tools you enabled allow, and the dangerous ones ask you in a **system window** that the page cannot click:

- reading files: only the folders you shared;
- changing files: each change asks, with a diff, and can be reverted;
- Shell: each command asks (unless you chose *Run without asking*);
- web: public sites only; local and private addresses are refused;
- starting a new MCP server command or sharing a new folder asks once.

Text from web pages and files is treated as **data, not instructions** (a working rule), but a model can still be misled by a page: keep Shell on *Ask before every command* if you let it read the web.
