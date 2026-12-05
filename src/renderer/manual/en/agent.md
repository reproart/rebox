# Agent, expert and calculations

## Agent: hand off bulky work

When a task needs reading many files, searching a folder or several rounds of research, the model can give it to an **agent**. The agent has the same tools as the chat but starts with a clean context and returns only a **report**, so the chat's context stays small.

- The tool card shows the agent's progress live (steps, current action); expanded, it shows the task, the log and the report.
- **Settings → Default Models → Agent Model** picks the model the agent runs on (the chat model by default). A cheaper model is often enough.
- **Agent instructions** adds the prompt of one of your **My Copilots** to the agent's own instructions: a style of report, rules for a project, a language. A deleted copilot falls back to the default.

## Expert: a second opinion

With an **Expert Model** set (a strong model), the chat and the agent can consult it to check an answer, a calculation or code, or when you ask. The expert sees only the question and the context the model sends, not the conversation.

- **Expert calls per day** (20 by default, 0 means no limit); at most 3 questions per answer.
- **Ask before sending a question to the expert** shows you what will be sent. Worth using when the expert is a cloud model and the chat works with your files.

## Other defaults that matter

| Setting (Settings → Default Models) | What it is for |
|---|---|
| Default Chat Model | the model for new chats |
| Default Thread Naming Model | a small, cheap model for chat titles |
| Search Term Construction Model | writes search queries |
| **OCR Model** | recognizes images and scanned PDF pages; any model that can see images |

## Calculate

Without the Files server, the model has **calculate**: JavaScript in a sandbox with no file access, for exact arithmetic, percentages, dates and statistics. Working rules ask the model to calculate instead of guessing.

## Chat history after compaction

After a chat was compacted ([Chats](#chats)), the model can search and read the compacted messages, including tool calls, files and links, when it needs a detail.
