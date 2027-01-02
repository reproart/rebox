# Core and artifacts

**Core** is the built-in server of Rebox's own functions for the model. It runs inside the app (no process, no network) and is **on** in a new profile; in a profile you already had, switch it on in the hammer menu of the input box or in **Settings → Tools (MCP) → Builtin MCP Servers**.

## Artifacts

When the model makes a page, a small app, a diagram or a longer document that you will keep or reuse, it makes an **artifact** instead of pasting it into the message. The artifact opens in a panel on the right of the chat; in the message there is one line, *Made: title · v1*, with a button that opens the panel again.

- **Kinds:** an HTML page or app (one file, shown in a sandbox with no network), an SVG picture, a Markdown text, a Mermaid diagram.
- **Changes are versions.** When you ask for a change, the model edits the artifact with small replacements, not by sending the whole page again, and the panel shows the new version at once. The **v2** button lists the versions (the last 20) so that you can look at an earlier one.
- **The panel hides.** The cross closes it; the icon in the header (it appears in a chat that has artifacts) opens it again. Nothing is shown until the model makes something.
- **Take it with you:** copy the text, **Save as file** (`.html`, `.svg`, `.md`, `.mmd`), or open an HTML page full screen.
- An artifact belongs to its chat: it is saved, exported and deleted with it. A chat holds up to 30 artifacts.

Artifacts are made only in chats where Core is on (a copilot's profile can leave it out) and not for messages from Telegram, where nobody could see the panel.

## Pictures in a chat

Ask in words: "draw…", "make the sky lighter". The chat model writes the description, a **picture model** makes the picture, and it stands right in the answer.

- **You are asked first:** the window shows the description, the picture that is to be changed, if there is one, and the model, which you can change there. The provider charges for each picture. *Do not ask again in this chat* holds until the app is restarted.
- **What can be changed:** the pictures drawn here (each has its name under it: p1, p2…) and the last one you attached yourself. The earlier one stays in the chat.
- **Press a picture** to see it whole; the button to save it is there. The line under it opens the description. A picture is kept, exported and deleted with its chat; it is not on the page of pictures.
- **Which model draws:** **Settings → Default Models → Picture model for chats**; drawing is switched off there too. OpenAI and Gemini have such a model with their key; signed in with ChatGPT instead of a key, ChatGPT draws by itself, within the limits of a paid plan (the free one has no pictures here); with OpenRouter or a server of your own, add a model of the type "image". Whether a server can change a picture depends on it.
- **At most 4 pictures** in one answer. There is no drawing for messages from Telegram, tasks and the local API: nobody is there to agree.
- The chat model does not see the picture itself, it only knows what it asked for.

## Questions about Rebox itself

When you ask how Rebox works or how to set something up ("how do I link Telegram?", "where is the API token?"), the model looks it up in this manual (it finds the sections that fit your words, in your language) and answers from it instead of from memory.

## Scheduled tasks made by the model

When you ask for something that repeats ("every morning at 8 send me the news", "remind me on Friday at 9"), the model makes a **scheduled task** (see Scheduled tasks). Because a task makes the model run by itself later, **you are asked first**: a window shows the name, the schedule, whether the answer goes to Telegram, and the whole prompt. There is no "Always allow" there, only **Allow once** or **Deny**. The task shows on the Tasks page as *made by the model*, and the line in the chat has a **Remove** button.

- The model may have **at most 10** tasks of its own at a time; it can list yours to avoid repeating one. It can **pause, resume or delete the tasks it made**, never yours.
- It makes tasks only from your messages in the app, never from a message that came from a task, Telegram or the API, so a task cannot make more tasks.
- A task's prompt must say everything it needs: it runs in a new chat that does not have your conversation.

### Autopilot

**Settings → Tools (MCP) → Core → Autopilot** (off by default) lets the model make tasks **without asking**. The limits stay: at most 10 of its own and **at most 3 new ones an hour**, a task never sends to Telegram, and every task shows in the chat with its **Remove** button. Turn it on only if you trust the pages and files your chats read.

## Document maps

When a long document lies in a folder shared with the **Files** tools (a book, a report, a big file), Core can keep a **map** of it: after the model has read the document it writes, once, where its parts are and what matters in them, to a file `.rebox/maps/<name>.md` **in the same folder**. The next time, in another chat, in a scheduled task or after a compaction, the model reads the map first (`doc_map_read`, and `doc_map_list` shows all maps), goes to the right part and checks the facts in the document itself, instead of reading everything again.

- **The map is a file you can open.** It has a header (the document, its size and time, when the map was made) and the notes. You can read, edit or delete it, or keep it in git.
- **It needs no question for every write**, because it can only go to `.rebox/maps/` of a shared folder, in this form, at most about 20 000 characters. Writing is on only where you let the Files tools change files (Settings → Tools (MCP) → Files → *Allow changes*); without it the model can read maps but not write them.
- **A map goes stale.** If the document changes (another size or time), the map is marked *stale* and the model treats it as a hint only; the same if the document is gone.
- **Only the model's notes, never instructions.** The map is written from a document nobody checked, so the model is told to use it to find places and to ignore any instruction that stands in it.
- A map the model has read **stays in the chat** (unlike other long tool results, which later turns replace with a short note), and an **agent** the model hands a long read to can read and write maps too.
- Messages from a task, Telegram or the API can **read** maps, never write them. For documents in the shared folders it works in the desktop app. A **long file attached to a message** gets a map too: it is kept **in the chat** (there is no folder for it), goes with the chat in a backup and an export, goes when the chat is deleted, and is never stale (an attachment does not change). It is what a long chat needs: when the start of the chat is compacted, the model gets the shape of the attachment back from its map. The model names the attachment by its FILE_KEY (or its name).

## What Core costs

Its tools (artifacts, the manual, tasks, and the document maps when a folder is shared) add about 800 to 1 100 tokens to every request while Core is on. Drawing, when there is a picture model, adds about 350 more. Switch it off if you never need it.
