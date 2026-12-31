# How model providers work

How to add one: [adding-provider.md](../adding-provider.md).

## From settings to a request

`getModel()` in [providers/index.ts](../../src/shared/providers/index.ts) is the only way to a model:

1. the provider's definition is found in the registry ([registry.ts](../../src/shared/providers/registry.ts)); definitions register themselves when `providers/index.ts` imports them;
2. its settings, the key or the OAuth token, and the model's data are put together;
3. the definition's `createModel` makes the model. A provider the user added has no definition: `createCustomProviderModel` ([utils.ts](../../src/shared/providers/utils.ts)) makes one of four classes by its type (OpenAI, OpenAI Responses, Claude, Gemini).

The model has one method for answers, `chatStream` ([types.ts](../../src/shared/models/types.ts)), and says what it can do: `isSupportToolUse()`, `isSupportVision()`, `isSupportReasoning()`. Retries, the tool loop and thinking levels are in the base class ([abstract-ai-sdk.ts](../../src/shared/models/abstract-ai-sdk.ts), [thinking.ts](../../src/shared/models/thinking.ts)).

## Which value wins

| Value | First | Then |
|---|---|---|
| Address, path | the provider's settings | the definition. With OAuth the definition's address always: the token is for it |
| Key | the OAuth token, when OAuth is on | the key in the settings |
| Models in the list | what the user saved | the provider's API, then the defaults and models.dev |
| Capabilities, window, longest answer | models.dev | the user's settings or the definition |
| Name of a model | the user's | models.dev |

- **The id of a custom provider must not be that of a built-in one.** It is the key of the settings, of the routing and of shared logins at once.
- **`chatbox-ai` is hidden**, not removed (`HIDDEN_PROVIDER_IDS`): old data and imports refer to it.

## models.dev

A catalog of models: windows, abilities, prices, release dates. The copy built into the app ([snapshot.generated.ts](../../src/shared/model-registry/snapshot.generated.ts), made by `pnpm run generate:model-snapshot`) is used until a newer one is fetched, at most once a week ([fetch.ts](../../src/renderer/packages/model-registry/fetch.ts)); *Background network requests* switches the fetching off. A model is found by its exact name, else by the longest known beginning that ends at `-`, `:` or `.` ([enrich.ts](../../src/shared/model-registry/enrich.ts)).

## Logging in instead of a key

| Provider | How | Code |
|---|---|---|
| OpenAI (and OpenAI Responses, with the same login) | the browser comes back to a local address | [openai.ts](../../src/main/oauth/providers/openai.ts) |
| Claude | the user pastes the code | [anthropic.ts](../../src/main/oauth/providers/anthropic.ts) |
| GitHub Copilot | a code to type on the site | [github-copilot.ts](../../src/main/oauth/providers/github-copilot.ts) |
| Qwen, MiniMax | see the files | [qwen.ts](../../src/main/oauth/providers/qwen.ts), [minimax.ts](../../src/main/oauth/providers/minimax.ts) |

The main process logs in and refreshes; [shared/oauth](../../src/shared/oauth) adds the token to requests. Two providers may share a login, never the choice between login and key (`activeAuthMode`).

Two details that look like mistakes and are not: OpenAI's return address must say `localhost`, as the local server does; Claude's `state` has to be the PKCE verifier itself (a test holds it).
