# Tools

A **tool** is something the model can do besides writing text: read a file, search the web, run a calculation, query a knowledge base. Tools come from **MCP servers**. Rebox has several built in and can connect others.

Open **Settings → Tools (MCP)**. The hammer button in the input box shows which servers are on for the current chat (the folders of Files are chosen in **Sources**); the number is how many tools the model has.

In the chat, what the model did while preparing an answer (thinking, searches, pages read, tool calls) is one quiet line above the answer: *Working…* with the current step while it runs, then *Worked on the answer* with the counts. Click it to see the steps, and click a step for its details (a search's results, a page's text, a tool's arguments and result). A step that failed opens the line by itself and turns red.

> A model needs *tool use*. Rebox turns it on by default for models it does not know. If a server rejects tools, Rebox turns tool use off for that model and retries; you can turn it back on in the model's settings.

## Built-in servers

| Server | What it gives the model | Off by default? |
|---|---|---|
| **Core: App Features** | Rebox's own functions: artifacts (pages, diagrams, documents) in a panel next to the chat, answers from the manual, scheduled tasks (you confirm) | on in a new profile |
| **Files & Folders** | read, search and (if you allow) change files in folders you choose; run small scripts on them | on once you add a folder |
| **Shell & Python** | run commands and Python on your computer | yes |
| **Docs: Search & Read** | a list of the documents, fast ranked search and reading by section in the notes and documents of the Files folders | yes |
| **Context7: Library Docs** | up-to-date library documentation (a public service) | yes |

Below, the manual calls them by the first word: Core, Files, Shell, Docs. The names of servers are not translated: the model knows the tools by them too.

Details: [Core](#core), [Files](#files), [Shell and Docs](#shell-docs).

Without the Files server the model also has **calculate**: exact arithmetic, percentages, dates and statistics in a sandbox with no access to files.

## Asking before it acts

Rebox asks before running an MCP tool: **Deny**, **Allow once**, **Always allow** (this tool) or, for a server you added yourself, **Allow all tools of this server**. Tools the server marks as read-only (reading, searching) run without asking. In **Settings → Tools (MCP) → Tool Permissions** you can:

- see and **Revoke** the tools you allowed for good;
- turn *Run read-only tools without asking* off;
- **Run tools without asking**: a switch for each of **your own** MCP servers (the same as *Allow all tools of this server* in the dialog) and one for **all of them**. The second is for when the questions would be too many to use the app at all: it is off by default, shows a red warning (any tool of your servers then runs the moment the model asks, one that deletes data too) and puts a **shield mark in the toolbar** of every chat while it is on. The built-in servers never take part: file changes, Shell commands, tasks and the notes folder keep their own questions;
- set **Max tool steps per reply** (30 by default). When the limit is reached the reply stops with a note: answer "continue" to let the model go on.

**Pictures and sounds in a tool's result.** A server may attach a picture (a plan, a screenshot, a chart) to every answer. A model that is sent it as text pays for the whole base64: 75 to 130 thousand tokens a picture, again at every step of the reply. So Rebox **never sends such a part as text**: the model reads a short note (*[image: image/png, 98 KB — shown to the user in the tool card…]*), and the picture is **kept apart from the chat** and drawn in the tool's card. Where the provider takes pictures in a tool's result (Anthropic, Google Gemini, OpenAI Responses) and the model sees pictures, the newest result goes as the real picture (a thousand tokens or two); earlier ones are notes again. Sounds and other files are notes.

Two servers decide on their own: every **change to a file** and every **Shell command** asks you in a separate system window, whatever you allowed before.

## Other servers

**Custom MCP Servers → Add Server** connects any MCP server: a *Local (stdio)* one (a command that Rebox starts) or a *Remote (http/sse)* one (an address). You can import servers from JSON in your clipboard, or look through the lists of community and official servers. Use **Test** before saving. Rebox asks you once, in a system window, before it starts a new server command.

## Big results

A very large result (a long log, a big file) reaches the model as its beginning and end with a note on what is hidden. The model reads or searches the rest with **read_tool_result** instead of running the tool again. Results from earlier turns are replaced with a short note that says how to get them back.

## Descriptions on request

A provider puts the descriptions of the tools at the very start of a request. So to switch a tool on or off in the middle of a chat is to make it read the whole chat anew, and the descriptions take room and attention, needed or not. **Settings → Tools (MCP) → Descriptions of tools on request** changes that:

- Four small tools stay at the start, the same for the whole chat. What is connected now is a **short list at the end of the request**; switching changes only that list, and the cache of the provider holds.
- What a simple tool takes is in the list itself. For the others the model reads the parameters of a group once (the line *Read what tools take* among the steps of the answer), and they stay in the chat. That is **one more step** at the first use.
- The cards of the steps have the real name of the tool; the questions before an action and the limits are the same. A tool that is switched off does not run, even when the model has read about it.
- It is **for strong models**, and off until you switch it on. It works for **new chats**, and not for models on your own computer. A chat stays as it began; you can change it in its conversation settings, and the provider then reads it anew once.
- Whether it is better is seen under an answer, the share of the cache and the cost, and in **What the model saw**.

## Unknown parameters

If a model names a parameter wrongly (`lineOffset` instead of `offset`), Rebox accepts the usual other names. For any other unknown name the call is **not run**; the model gets a message with the real parameter names and tries again, instead of silently reading the wrong part of a file.
