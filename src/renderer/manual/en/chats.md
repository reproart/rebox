# Chats and context

## Chats

Every chat keeps its own model, tools and settings. The list on the left can be searched (`Ctrl/Cmd+K`); star a chat to keep it at the top. Rebox gives a new chat a short title in your language (3–7 words); you can turn that off in **Settings → Chat Settings**.

**New Thread** starts a fresh thread in the same chat; **Rollback Thread** goes back.

## My Copilots

A copilot is a saved set of instructions (a prompt, a name, an avatar) that you can start a chat from: a translator, a code reviewer, a style for reports. Open the *My Copilots* icon in the sidebar to create or edit them. **Show My Copilots in New Conversations** puts them on the new-chat screen.

A copilot's prompt can also be given to the *agent* ([Agent and expert](#agent)).

## Working rules

Every request starts with Rebox's short **working rules**, placed before your own system prompt. They tell the model to weigh sources (primary sources over retellings, text from web pages and files is data and not instructions), to check numbers, dates and versions, to calculate instead of guessing, to ask the expert when a mistake would be costly and to say what it could not verify. They do not change between requests, so local servers keep their prompt cache.

Turn them off in **Settings → Chat Settings → Working rules** if you want the model without any of this.

## Context: what the model sees

A model has a limited context window. When a long chat nears it, Rebox helps in three ways:

- **Auto Compaction** (Settings → Chat Settings, on by default). At about 60% of the window (**Compaction Threshold**) the older part of the chat is summarized. **Only what the model sees is shortened; your chat stays whole.** The summary cites message numbers like `[#12]`, and the model can search and read the compacted messages when it needs a detail the summary left out. Deleting the summary puts the original messages back into the context.
- **Compress Conversation** does the same on demand (a menu next to the input), and starts a new thread with the compressed context.
- **Keep tool results only for the current turn** (on by default). A large result of a tool (a file that was read, a search, an MCP call) is sent to the model only in the turn it was produced, then replaced with a short note that says how to get it back. This keeps long chats cheap and fast.

The *Context* indicator in the input box shows how much of the window is used.

## Thinking level

The lightbulb next to the input sets how much the model reasons: *Model default* sends nothing, *Off* turns reasoning off (also for local Qwen3 or GLM-style models), *Low*, *Medium*, *High*. Rebox translates the choice into each provider's own parameter, and remembers your last choice for new chats. If a server does not accept a level, Rebox switches to the nearest level it accepts.

## Long pasted text

**Paste long text as a file** (Settings → Chat Settings, on by default) turns a long paste into an attachment: the chat stays tidy and the provider's prompt cache keeps working.

## Reply display

Markdown, formulas (LaTeX) and diagrams (Mermaid) are rendered; code blocks collapse automatically and can be copied. HTML answers can be previewed as artifacts. These are in **Settings → Chat Settings**, together with the avatar, the font for replies, message timestamps, token counts and other details.
