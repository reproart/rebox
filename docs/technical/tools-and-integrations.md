# Tools the model gets

## Where they come from

| Source | Code | Runs in |
|---|---|---|
| Rebox's own toolsets | [toolsets](../../src/renderer/packages/model-calls/toolsets) | the window; some ask the main process |
| Built-in servers: Files, Docs, Shell | [src/main/mcp](../../src/main/mcp) | the main process, connected in memory like an MCP server |
| Core | the toolsets of artifacts, the manual, tasks, reactions, document maps | the window; "Core" is only the switch for them |
| MCP servers the user adds, Context7 | [controller.ts](../../src/renderer/packages/mcp/controller.ts) | a program (stdio, started by the main process) or an address (http, from the window) |

[tools-builder.ts](../../src/renderer/stores/session/tools-builder.ts) puts together what one message gets, from the chat's settings, the model's abilities and where the message came from. [orchestration.ts](../../src/renderer/stores/session/orchestration.ts) calls it.

A tool of a server is named `mcp__<server>__<tool>` after the **name** of the server. The model, the saved permissions and old chats know this name, so the name of a built-in server cannot be changed; what the screen shows can.

## Rights

- **By origin of the message.** From Telegram, tasks and the local API: only tools that declare themselves read-only (unless the user allowed more for Telegram). An event that is not trusted also loses the notes and the other chats.
- **By question.** A tool of a server asks before it runs, unless it is read-only or the user allowed it ([approval.ts](../../src/renderer/packages/mcp/approval.ts)). File changes and Shell always ask, in a window of the main process that a page cannot press.
- **Commands and folders** are trusted by the main process ([mcp-trust.ts](../../src/main/mcp/mcp-trust.ts)), not by the settings, which the window writes.

## What the model is told

A tool's description is one line that never changes with the chat, because the list of tools stands in front of the provider's prompt cache. What varies, and how to use a set of tools, goes into the tail of the newest message ([tail-context.ts](../../src/renderer/packages/model-calls/tail-context.ts)).

Results: a large one is whole in its own turn and a note with its id later; `read_tool_result` brings it back ([tool-history.ts](../../src/shared/context/tool-history.ts)).

## Adding a tool of Rebox's own

1. A file in `toolsets` that returns `tools`, and a `description` if the model needs more than the line.
2. Add it in `tools-builder.ts`, with the conditions, and decide whether the sub-agent gets it.
3. If it brings in **nothing from outside**, add its name to [tool-kinds.ts](../../src/renderer/packages/model-calls/tool-kinds.ts). Otherwise every chat gets the rules about sources.
4. If it changes something, decide who may use it: nobody is there to confirm for Telegram, tasks and the API.
5. A name for the screen in [tools/index.ts](../../src/renderer/packages/tools/index.ts), a line in the manual in both languages.
6. Look at what is sent: [api-test-plan.md](../api-test-plan.md).

## Web search

[web-search](../../src/renderer/packages/web-search): Bing (no key), Brave, Tavily, BoCha, Querit, DeepSeek. The results are cached for five minutes. `parse_link` reads a page in the app itself ([web-fetch](../../src/main/web-fetch): public addresses only, a hidden sandboxed window for pages made by scripts), or through Tavily or DeepSeek if the user chose that.

A model without tools gets no `web_search`: Rebox asks it for a query, searches, and puts the results into that one message ([legacy-tool-fallback.ts](../../src/renderer/stores/session/legacy-tool-fallback.ts)). With search off, the chat may offer to switch it on ([web-offer.ts](../../src/shared/web-offer.ts)).
