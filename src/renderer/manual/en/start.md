# Quick start

Rebox is a desktop client for AI models. It talks to the providers you set up yourself (OpenAI, Claude, Gemini, DeepSeek, OpenRouter, local servers such as Ollama, LM Studio or vLLM) and keeps your chats, settings and keys on your computer.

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
| book | knowledge bases and offline libraries for this chat ([Knowledge bases](#knowledge)) |
| lightbulb | how hard the model thinks: Model default, Off, Low, Medium, High (only for models that can reason) |
| globe | web search for the chat ([Web search](#web)) |
| double check | second pass for the **next message only**: a fresh run of the same model checks the answer against sources ([Agent, expert, second pass](#agent)) |

Under **Settings → Keyboard Shortcuts** you can see and change the keys. By default: `Ctrl/Cmd+N` new chat, `Ctrl/Cmd+K` search, `Ctrl/Cmd+E` web search on or off, `Ctrl/Cmd+I` focus the input, `Ctrl+Enter` send without asking for a reply.

## Where things are

| I want to… | Go to |
|---|---|
| change the model, add a provider | Settings → Model Provider |
| let the model read files in a folder | Settings → MCP → Files ([Files](#files)) |
| search my notes and documents | Settings → Knowledge Base ([Knowledge bases](#knowledge)) |
| keep a backup | Settings → General → Data Backup ([Backups](#backup)) |
| see what Rebox sends over the network | [Privacy and network](#privacy) |
| create reusable instructions | the *My Copilots* icon in the sidebar ([Chats](#chats)) |
| generate pictures | the image button next to **New Chat** (needs an image model in a provider) |
| write to a chat from my phone | Settings → Telegram ([Telegram](#telegram)) |

## Updates

Rebox checks this project's releases page once a day and shows a banner in the sidebar when a new version is out. Downloading and installing is up to you (**About → Download**). You can turn the check off in **Settings → General**.
