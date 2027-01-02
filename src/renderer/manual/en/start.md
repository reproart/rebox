# Quick start

Rebox is a desktop client for AI models. It talks to the providers you set up yourself (OpenAI, Claude, Gemini, DeepSeek, OpenRouter, local servers such as Ollama, LM Studio or vLLM) and keeps your chats, settings and keys on your computer.

## First start: the welcome setup

On a clean install Rebox opens a short **welcome setup**. Every step can be skipped, nothing is required, and a step you finish is saved at once, so closing it half way loses nothing (it is offered once more at the next start). You can run it again any time from **Settings → General Settings → Data → If something is wrong → Run the welcome setup**.

1. **Restore from a backup** (on the first screen), if you are moving from another install.
2. **Connect a model**; one of three is enough. **ChatGPT**: sign in with your account in the browser, a free one will do. No key is needed, answers count towards the limits of your plan, and GPT-6 Luna (`gpt-6-luna`), which the free plan has too, becomes the default model. Or a key of **DeepSeek** or **OpenRouter**. Each key is checked with a request that costs nothing, so a wrong key is told at once. With a DeepSeek key Rebox sets the fast model (`deepseek-flash`) as the default and for naming chats, DeepSeek as the web search, and web search on in new chats, but only where you have not chosen anything yet; the last screen lists what it set.
3. **Choose a model** (with an OpenRouter key): the newest models of the well-known vendors, from OpenRouter's live list with the price per million tokens, and a search over all models.
4. **Check that it works**: a short test message in a chat of its own, with the reason if it fails.
5. **Offline resources**: the voice model, the offline search model for knowledge bases and the offline-library engine, all selected, with the sizes. **Nothing is downloaded until you press the main button, *Download selected*** (the downloads then go on in the background after you move on); if you press *Next* with something chosen and not downloaded, a window asks whether to download it first.
6. **A few choices**: a folder the model may work with, web search in new chats, and the background network requests.
7. **What else is here**: links to Telegram, tasks, notes and the local API.

Other providers (OpenAI, Anthropic, local servers) are added as described below.

## 1. Add a model provider

1. Open **Settings → Model Provider**.
2. Pick a provider in the list, or press **Add** for your own (any OpenAI-compatible server).
3. Enter the API key (and the address, for a local server) and fetch the list of models.

A local server needs no key, only its address, for example `http://127.0.0.1:11434` for Ollama.

## 2. Choose the default models

**Settings → Default Models** sets which model new chats use, which one names the chats, and which ones do special jobs (OCR for images and scanned PDFs, the agent, the expert). You can leave everything on *Auto*: the chat model is then used.

## 3. Start a chat

Press **New Chat**, type in the box at the bottom and press **Enter**. The row of icons under the box is where most features live:

| Icon | What it does |
|---|---|
| **+** | attach a file, an image or a link ([Attachments](#attachments)) |
| hammer with a number | the tools (MCP servers) switched on for this chat ([Tools](#tools)) |
| stack | **Sources**: where the model may look: the internet, knowledge bases, offline libraries, a book, folders, notes. The icons of what is on stand next to it ([Sources](#knowledge)) |
| lightbulb | how hard the model thinks: Model default, Off, Low, Medium, High (only for models that can reason) |
| double check | second pass for the **next message only**: a fresh run of the same model checks the answer against sources ([Agent, expert, second pass](#agent)) |

Under **Settings → Keyboard Shortcuts** you can see and change the keys. By default: `Ctrl/Cmd+N` new chat, `Ctrl/Cmd+K` search chats and fragments, `Ctrl/Cmd+F` find in the open chat, `Ctrl/Cmd+E` web search on or off, `Ctrl/Cmd+I` focus the input, `Ctrl+Enter` send without asking for a reply.

## The start screen

Click the **name of the app** above the chat list. The screen shows what the list does not:

- **While you were away:** the results of tasks you have not opened yet, with the first words of the answer; a failed task has its reason and **Retry**. A result leaves when you have opened its chat or pressed *Mark as seen*, and after a week.
- **Pick up where you left off:** the last chat with the words you stopped at, the book you have not finished, and the last note.
- **Next:** the nearest task.

At the top is a line of **projects**, and under it a line of **tags** in the order of the alphabet: the most used, as many as fit. **All tags** unfolds the others; the list folds by itself when you have chosen a tag. The tags are taken from the names of chats and tasks and from the text of notes (the notes folder counts too). Choose a tag, and the screen gathers everything that carries it: chats, notes, files, tasks. Of the chats a task makes at each run only the last is shown. A new chat begun from here gets the tag by itself.

A tag only gathers things. It **does not open** folders or notes to the model: **Sources** are for that.

The input box at the bottom starts a new chat. **New Chat** still opens a clean page, and *About* opens with the **i** icon at the bottom of the sidebar.

### Projects

A project is a **pinned tag**. Choose a tag on the start screen and press **Pin as a project**: it gets a name, a goal, instructions for the model and a to-do list, and stands in the line above the tags with the number of things left to do. Nothing has to be moved: the project holds all that has its tag, and one thing can be in several projects.

The whole project is one **fragment** with the tag `#project` and the tag it is about. You can write it yourself, also as a file in the notes folder:

```
# Home

Finish the bathroom by March.

## Instructions

We measure in centimetres.

## To do

- [ ] choose the tiles

#project #home
```

- The **chats** of the project are a list of their own above the fragments and files. A chat with both `#project` and the tag in its name (*Audio #project #audio*) is the **main chat**: it always stands first.
- The **goal** is the text under the name. The **instructions** are the section *Instructions*. **Things to do** are the lines `- [ ]`.
- Tick and add things to do right on the project's screen. In a chat of the project select a part of an answer and press **To do**: it goes on the list.
- A **new chat** begun from the project's screen gets the tag, the goal and the instructions (you see them as the first message of the chat). The to-do list is not sent to the model. When you change the project later, chats that have begun stay as they are.
- The project only offers **sources**: a knowledge base with the tag in its name (*Estimates #home*) appears above the input box as a question, "Search in … too?". You switch it on.
- **Unpin** takes the tag `#project` away; the fragment and all the rest stay.

## Where things are

| I want to… | Go to |
|---|---|
| change the model, add a provider | Settings → Model Provider |
| let the model read files in a folder | **Sources** under the input box → Folders ([Files](#files)) |
| search my notes and documents | **Sources** → Knowledge bases → New base from files ([Knowledge bases](#knowledge)) |
| keep a backup | Settings → General Settings → Data ([Backups](#backup)) |
| see what Rebox sends over the network | [Privacy and network](#privacy) |
| create reusable instructions | the *My Copilots* icon in the sidebar ([Chats](#chats)) |
| generate pictures | ask in a chat (see [Core](#core)) or the image button next to **New Chat** (needs an image model in a provider) |
| write to a chat from my phone | Settings → Telegram ([Telegram](#telegram)) |

## Updates

Rebox checks this project's releases page once a day and shows a banner in the sidebar when a new version is out. Downloading and installing is up to you (**About → Download**). The download is checked against the checksum that GitHub publishes; without one Rebox installs nothing itself and opens the page of the release. You can turn the check off in **Settings → General Settings → Work and network**.
