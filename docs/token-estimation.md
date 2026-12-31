# The token counter

The number under the input box is an estimate of the next request. The automatic compaction decides by the same number, so an error here is not cosmetic: counted too low, a chat outgrows the model's window; too high, it is compacted for nothing.

## What is counted

| Part | How | Code |
|---|---|---|
| Text of the messages in the context | tokenizer, in the background, kept on the message (`tokenCountMap`) | [token-estimation](../src/renderer/packages/token-estimation) |
| Attachments | the same, by what is sent: whole, or the preview of a long one | [analyzer.ts](../src/renderer/packages/token-estimation/analyzer.ts) |
| Tool calls of earlier turns | roughly, by length: the call and what is sent of its result | [tool-history.ts](../src/shared/context/tool-history.ts) |
| Rules and descriptions of the tools | roughly; taken from the last answer, where the size was kept (`requestOverhead`) | [request-overhead.ts](../src/shared/context/request-overhead.ts) |
| The message being typed | tokenizer, at once | [analyzer.ts](../src/renderer/packages/token-estimation/analyzer.ts) |

**Not counted: what goes with one message only** (finds in other chats and notes, how to answer a message from Telegram, search results for a model without tools). The next request does not have it.

**When something new is added to a request, decide which of these it is.** The rule for tool calls is written once, in `tool-history.ts`, for the request, the counter and the compaction; do not repeat it elsewhere.

## The work in the background

`useTokenEstimation` asks the analyzer what is known. What is not becomes tasks in [computation-queue.ts](../src/renderer/packages/token-estimation/computation-queue.ts): one at a time, the text being typed first, then the newest messages; the tasks of a chat are dropped when it is left. [result-persister.ts](../src/renderer/packages/token-estimation/result-persister.ts) writes the results to the chat at most once a second, so the number grows while a long chat is counted.

The tokenizers are `cl100k_base` and a rule of thumb for DeepSeek ([tokenizer.ts](../src/renderer/packages/token-estimation/tokenizer.ts)). For other models it is an approximation; the exact numbers are those the provider returns with an answer.

## The compaction

[compaction.ts](../src/renderer/packages/context-management/compaction.ts) compares the conversation with a share of the window (60 % by default). The rules and tools are taken **off the window** and not added to the conversation: a compaction cannot shorten them, and with many tools in a small window it would run at every message.
