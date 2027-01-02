# Telegram

Link a **Telegram bot** to one Rebox chat and you can talk to that chat from your phone. What you write to the bot from your own Telegram account goes into the chat as if you had typed it, and the answer comes back to Telegram. It is **one chat**: you see everything on the computer too, so the history is the same in both places.

## The idea and its limits

- Rebox polls Telegram from your computer; no server and no open port are needed. The price is that **Rebox must be running** on the computer. Its window may be closed: it is only hidden then, and Rebox goes on answering (see [Tasks](#tasks)). If you have switched that off, messages wait for the window (up to an hour) and the bot says so once.
- Only **you** are answered. The bot is linked to your Telegram account by a one-time code; everyone else gets no reply at all.
- Text and **voice messages**. Photos and files get a short refusal. A voice message is recognized on your computer by the speech model of **Settings → Voice input** (the same model and language; install it there once). The bot sends the words back (*🎤 …*) so you see what was heard, and then the text is handled as if you had typed it. A recording longer than 10 minutes or bigger than 20 MB is refused; nothing leaves the computer except the download from Telegram.
- One answer at a time: a message that arrives while the chat is busy (also with something you typed on the computer) waits its turn.

## Set it up

1. In Telegram open **@BotFather**, send `/newbot`, choose a name, and copy the **token** it gives you.
2. In Rebox open **Settings → Telegram**, paste the token, choose the chat to link and press **Connect**.
3. Rebox shows a **pairing code**. Open your bot in Telegram (**Open the bot**) and send it the code. The first account that sends it is linked.
4. Write to the bot. Rebox shows *typing…* in Telegram while the model works, then sends the answer.

To link another account press **Link another account**; to stop press **Disconnect** (the token is forgotten). You can change the linked chat at any time.

## Who can do what: the safety rules

A bot's name is public, and a message from Telegram is a **remote input** into your computer. So:

- **Only the linked account is answered.** A wrong pairing code five times blocks further tries for ten minutes. Groups and channels are ignored.
- **Tools are restricted by default.** A message from Telegram runs **without Shell and without changing files**: the model keeps only the tools that their servers declare read-only (reading files, searching, the web, knowledge bases, calculation). Otherwise anyone who got into your Telegram account could run commands on your computer. The switch **Allow all tools for messages from Telegram** lifts the restriction; use it only if you accept that risk. A message that came from Telegram carries a *Telegram* mark in the chat.
- **Privacy.** Messages and answers pass through **Telegram's servers**, and bot chats are not end-to-end encrypted. Everything else works as in the chat on the computer; the model provider receives the same text it would receive anyway. Turn the connector off if some chats must never leave the computer.
- **The token** is kept encrypted with your system's keychain where there is one (macOS, Windows, Linux with a keyring); without a keychain it is stored in the settings file like the API keys. Anyone with the token can read the bot's messages, so revoke it in @BotFather if it leaks.

## What goes back to Telegram

- The **answer to a message you wrote from Telegram**, as formatted text (bold, code, links, quotes; tables as a monospace block). Long answers are cut into several messages.
- A failed or stopped answer comes as a short note (*⚠️ …*, *⏹ …*).
- With **Send answers to messages typed on the computer to Telegram too** the answers to your computer messages go there as well (off by default). Regenerating an answer on the computer does not send the new one by itself (unless that switch is on).
- **Second pass** and the other chat settings work as in the chat; the second-pass icon is not used for messages from Telegram.

## The tag #telegram: finding what went there

Everything that came from Telegram or went there has the tag **#telegram**: your messages from the phone, the answers sent to it (to your messages, mirrored ones, the results of scheduled tasks). It is a mark on the message, not a word in its text, so the model never reads it. It shows as a small *#telegram* under the message.

- **Search** (`Ctrl/Cmd+K`): write `#telegram` among the words, `#telegram modbus`, to search only those messages; `#telegram` alone lists them.
- **Chats:** the chat the bot is linked to, and the chats of tasks that sent results to Telegram, have the tag in the **#** filter of the chat list (the chat's name is not changed).
- **The model** can search only what went to Telegram ("what did the bot send me about Modbus?"): its tool for other chats takes an *only Telegram* option, and an empty query gives the latest messages. This needs **Memory of earlier conversations → All chats** (Settings → Chat).
- Chats from before the tag have it on your messages from Telegram and on the answers that follow them; older mirrored answers and task results cannot be recognised.

## Instructions for the answers

A message from Telegram is read on a phone, and Telegram cannot draw everything a chat on the computer can: **Mermaid diagrams, formulas and wide tables do not render there**. So Rebox adds a short instruction to every message that comes from Telegram, and only to those. **Settings → Telegram → Instructions for answers to Telegram messages** holds it:

- By default it says: you are read in Telegram on a phone, answer briefly, no Mermaid, no LaTeX, no wide tables, use only formatting Telegram has (bold, italics, code, links, quotes, lists), and offer to continue if the answer is long. Edit it as you like, or press **Restore the default text**.
- An empty field means no instruction at all.
- The instruction goes to the model with the request, next to the date and the tool notes, and not into your message: your message in the chat stays as you wrote it, and the history is not changed. It works for the whole answer, with tools and a second pass.
- Ask for length in **words or paragraphs** ("at most 120 words", "two short paragraphs"). A model cannot count tokens, so "about 300 tokens" is not followed reliably.
- The text is saved on the message together with the *Telegram* mark, so regenerating that answer on the computer uses the same instruction, and a later edit does not change old answers. Up to 2000 characters.

## If it does not work

- *Telegram does not accept this token*: copy it again from @BotFather (`/mybots`).
- *Another program is reading this bot*: only one program can poll a bot. Stop the other one, or make a second bot.
- *The bot does not answer*: check that Rebox is running, the status in **Settings → Telegram** says *Connected*, and **Background network requests** is on in **Settings → General Settings → Work and network** (the connector needs it).
- Messages wait for the window: open Rebox; they are delivered in order.
