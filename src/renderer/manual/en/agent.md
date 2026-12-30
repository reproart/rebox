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

## Second pass: a fresh check of the answer

**The idea.** A model that checks its own answer in the same conversation tends to agree with itself: it sees its own reasoning and finds it convincing. What helps is a **fresh pair of eyes with access to the sources**: a second run of the same model that gets only the question and the draft answer, does not see how the draft was reached, and has to check every claim that matters against a source (open the page, read the file, run the code). People who tried this with local models report that most of the gain comes from the second run reading a source the first one skipped and noticing errors the first run could not see in its own work. The first run is fast and cheap; the second is where reliability comes from.

**How it works in Rebox**

1. You switch it on for one message with the **double-check icon** in the row under the input box, next to the globe. It lights up and applies to the **next message only**; after you send it, the icon goes off by itself. Your message gets a small "Second pass" mark.
2. The model writes its answer as usual. You see the draft with the line *Checking the answer with a fresh pass…*.
3. A fresh run of the **same model**, in a clean context and with **the same tools** (web search, files, knowledge base, code), gets your request, the few messages before it and the draft. It checks the claims against sources and writes a **report**: what is confirmed, what is wrong, what could not be verified (each with evidence), and what is missing.
4. The model gets the report and writes the **final answer**. It applies only the corrections that have evidence and says in a line what changed.
5. In the chat, the **Second pass** card above the answer holds the draft, the steps of the check and the report; the text below the card is the final answer. If the check fails, the draft stays as the answer and the card says why.

**When it is worth it.** Facts, numbers, dates, research with sources, code review, summaries of documents: anything where a mistake costs more than a minute. **When it is not.** Casual talk, translation, creative text, "how would you do it?" questions: there is nothing to verify, and the second pass only costs time.

**Cost.** About twice the time and tokens, more when the check searches a lot. With a local model that is free; with a cloud model it is money. This is why it is off by default and chosen per message.

**Good to know**

- Without tools (web search off, no files, no knowledge base) the check can only re-read the draft with fresh eyes, which is much weaker. Turn on the tools for the question that matters.
- The reviewer sees the text of your request and the names of attached files, not their content, unless its tools can reach them.
- It runs on the chat model, not on the Agent Model from the settings: the point is the same model with a clean context.
- The card with the draft and the report is for you. In later turns the model sees only the final answer.
- Regenerate (the circular arrow) repeats the answer with a second pass, as the mark on your message says.
- The final answer is written by the chat model, which may reject a correction it can show to be wrong. When it matters, open the card and read the report.

## Other defaults that matter

| Setting (Settings → Default Models) | What it is for |
|---|---|
| Default Chat Model | the model for new chats |
| Model for Chat Titles | a small, cheap model for the titles of chats and chapters and for the summary of a compaction |
| Search Term Construction Model | writes search queries |
| **OCR Model** | recognizes images and scanned PDF pages; any model that can see images |

## Calculate

Without the Files server, the model has **calculate**: JavaScript in a sandbox with no file access, for exact arithmetic, percentages, dates and statistics. Working rules ask the model to calculate instead of guessing.

## Chat history

The model can search and read the messages of a chat that it no longer sees, because the chat was compacted or the context limit cut them off, including tool calls, files and links, when it needs a detail. With **Memory of earlier conversations → All chats** it can also search your other chats ([Chats](#chats)).
