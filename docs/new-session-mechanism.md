# The new chat on the home page

The home page ([routes/index.tsx](../src/renderer/routes/index.tsx)) shows a chat that does not exist yet. It is made when the first message is sent, so opening the app or pressing *New Chat* leaves nothing behind.

Until then the chat has the id **`new`**, and what the user chooses is kept in three places:

| What | Where |
|---|---|
| Model, copilot, prompt, skills, chat settings | the page's own `session` state |
| Knowledge bases, ZIM books, a book the chat is about | `newSessionStateAtom` ([uiAtoms.ts](../src/renderer/stores/atoms/uiAtoms.ts)) |
| Web search on or off | `sessionWebBrowsingMap['new']` ([uiStore.ts](../src/renderer/stores/uiStore.ts)) |

`handleSubmit` then makes the chat with a real id, moves the second and the third to it, clears them, switches to the chat and sends the message.

**When adding a choice that a chat has before its first message:** keep it in one of these, move it in `handleSubmit`, and clear it there. Otherwise it is lost with the first message, or it leaks into the next new chat. The input box takes the id `new` for both cases, so test it on the home page and in a chat.

A chat made in another way (the local API, a task, Telegram) does not go through this page.
