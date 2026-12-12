# Scheduled tasks

A task is a question that Rebox asks **by itself** at the time you choose, and the answer can come to your phone through [Telegram](#telegram). Typical uses: a morning digest of the news you follow, a daily check of a page or a folder, a weekly summary, a reminder that needs a web search.

## How it works

- **Tasks** is pinned above the chats (under **Notes**). Press **+**, give the task a name, write **what to ask**, and choose **when**: every day, on weekdays, on chosen days of the week, every few hours, or once. Times are those of your computer.
- Every run is a **new chat** named *Task name — date*, tagged `#task` (the tag is hidden, but the tag filter finds all the chats of tasks). The question is the first message; the chat is a normal chat, so you can continue it.
- A task can use one of **your copilots**: it then answers in that copilot's way (its prompt, model, tools, skills).
- With **Send the answer to Telegram** the answer goes to your linked Telegram account under the task's name (*⏰ Morning news*). The switch is available when Telegram is connected ([Settings → Telegram](#telegram)). Telegram's answer instructions apply, so the text is short and fits a phone.
- Each card shows the schedule, the next run, and how the last run went (with a link to its chat). **Run now** starts a task at once without changing its schedule; the switch pauses it; **Edit** and **Delete** do what they say.

## What to know

- **Rebox must be open.** The window runs the tasks; with the window closed nothing runs. A minimized window or the tray is fine. If a task was due while Rebox was closed or the computer slept, it runs **once** when Rebox is open again (marked *late*), not once for every missed time.
- **One task at a time.** If several are due, they run one after another.
- **No Shell and no file changes.** Nobody is there to confirm, so a task works like a message from Telegram: it keeps only the tools that are read-only (web, reading files, knowledge bases, calculation). The first version has no switch to allow more.
- **A run that takes longer than 20 minutes is stopped** and reported as failed. A failure (no model, network, an error of the provider) is shown on the card and sent to Telegram too.
- A task that runs **once** switches itself off afterwards.
- Tasks are included in a backup together with the copilots.
