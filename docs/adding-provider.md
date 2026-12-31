# Adding a model provider

First ask whether one is needed: any server with an API like OpenAI's, Claude's or Gemini's works as a **custom provider** from the settings, without code. A built-in one is worth it for its own login, its own parameters, or a list of models people should not have to type.

How the parts fit together is in [technical/ai-providers.md](technical/ai-providers.md).

1. **The id.** Add it to `ModelProviderEnum` in [types/provider.ts](../src/shared/types/provider.ts). It is stored in people's settings and chats, so it can never be changed.
2. **The model class** in [definitions/models](../src/shared/providers/definitions/models). For an API like OpenAI's extend `OpenAICompatible`; [groq.ts](../src/shared/providers/definitions/models/groq.ts) is the shortest example. Otherwise extend `AbstractAISDKModel`.
3. **The definition** in [definitions](../src/shared/providers/definitions): one call of `defineProvider()` with the name, the address, the default models and `createModel` ([groq.ts](../src/shared/providers/definitions/groq.ts)). Give each default model its `capabilities` and `contextWindow`: the counter and the tools depend on them.
4. **The import** in [providers/index.ts](../src/shared/providers/index.ts). The order of the imports is the order on the screen.
5. **models.dev**, if it lists the provider: `modelsDevProviderId` in the definition and the same pair in [provider-mapping.ts](../src/shared/model-registry/provider-mapping.ts). A test holds the two together.
6. **The icon**: `<id>.png` in `src/renderer/static/icons/providers`, or a case in [ProviderIcon.tsx](../src/renderer/components/icons/ProviderIcon.tsx).

Check it:

- `pnpm exec vitest run src/shared/providers` (the contract tests) and `pnpm exec tsc --noEmit`;
- by hand: an answer that streams, stopping it, a tool call and the next message after it, a picture if the model sees them, a wrong key;
- whether the provider takes the tool calls that another provider made earlier in the same chat.

If the provider makes requests on its own, or changes where data goes, add it to the table *Where Rebox connects* in the [README](../README.md) and to the privacy page of the manual.
