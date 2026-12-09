# Testing Strategy and Implementation

## Current Testing Infrastructure

### Test Framework
- **Vitest** - Modern, ESM-first test runner with excellent TypeScript support
- **@ai-sdk/provider-utils/test** - Mock server utilities for AI provider testing
- **Testing Library** - Component testing utilities

### Test Configuration
```typescript
// vitest.config.ts
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    env: {
      NODE_ENV: 'test',
    },
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    exclude: ['node_modules', 'dist', 'release', '.erb'],
  }
})
```

### Test Commands
The project uses pnpm (`pnpm install --frozen-lockfile` once, then):

```bash
pnpm run build                                   # also generates src/renderer/routeTree.gen.ts, which some tests import
pnpm test                                        # all tests once (same as `pnpm exec vitest run`)
pnpm exec vitest run src/main/mcp/files-server.test.ts   # one file
pnpm exec vitest run -t "search_files"           # tests whose name matches
pnpm exec tsc --noEmit                           # type check (CI runs it with NODE_OPTIONS=--max-old-space-size=12288)
```

- `pnpm run test:watch` - tests in watch mode
- `pnpm run test:ui` - Vitest UI for interactive debugging
- `pnpm run test:coverage` - coverage report

CI (`.github/workflows/build.yml`) runs the build, `vitest run` and `tsc --noEmit` on every push; the
`rag-golden` job adds the search golden set with the embedding model (see `eval/rag-golden/README.md`).
The behaviour eval in `eval/` drives a real build and is run by hand before a release.

## Existing Test Coverage

### ✅ Completed Tests

1. **AI Provider Adapters** (`src/shared/models/`)
   - OpenAI streaming and tool calls
   - Error handling (rate limits, network errors)
   - Message format conversion
   - Stream parsing and response handling

2. **Utility Functions** (`src/shared/utils/`)
   - API URL normalization (`llm_utils.test.ts`)
   - Message sequencing and merging
   - ContentParts array handling

3. **Content Processing** (`src/renderer/`)
   - Base64 image parsing (`base64.test.ts`)
   - LaTeX rendering (`latex.test.ts`)
   - Provider configuration parsing (`provider-config.test.ts`)

4. **Message Handling** (`src/renderer/utils/`)
   - Message role sequencing
   - Empty message filtering
   - Multi-part content merging
   - Image content handling

## Testing Patterns and Best Practices

### Mock Server Pattern
For AI provider testing, use `createTestServer` from `@ai-sdk/provider-utils/test`:

```typescript
import { createTestServer } from '@ai-sdk/provider-utils/test'

const server = createTestServer({
  'https://api.openai.com/v1/chat/completions': {
    headers: { 'Content-Type': 'text/event-stream' },
    chunks: [
      'data: {"id":"1","object":"chat.completion.chunk","choices":[{"delta":{"content":"Hello"}}]}\n\n',
      'data: [DONE]\n\n',
    ]
  }
})
```

### Handling Dynamic Responses
Use `callNumber` parameter for different responses per call:

```typescript
const server = createTestServer({
  'https://api.openai.com/v1/chat/completions': ({ callNumber }) => ({
    chunks: callNumber === 0 
      ? ['data: {"choices":[{"delta":{"tool_calls":[...]}}]}\n\n']
      : ['data: {"choices":[{"delta":{"content":"Result"}}]}\n\n']
  })
})
```

### Environment-Aware Code
Suppress console output in tests:

```typescript
if (process.env.NODE_ENV !== 'test') {
  console.error('Error message')
}
```

## Test Coverage Goals

### High Priority (Core Functionality)
- [x] AI provider adapters - Basic streaming and error handling
- [x] Message processing core logic
- [ ] Data storage layer (BaseStorage)
- [x] Session management (compaction, memory of other chats, tool building; `src/renderer/stores/session`, `src/shared/chat-history`)
- [ ] Settings management

### Medium Priority (Features)
- [x] Content rendering (LaTeX, Markdown basics)
- [x] Provider configuration
- [x] File processing and uploads (PDF, tables, OCR: `src/main/pdf`, `src/main/file-parser`)
- [x] Knowledge base integration (chunker, hybrid search, folder sources, golden set: `src/main/knowledge-base`)
- [x] MCP server communication (Files, Shell, Docs servers and their trust checks: `src/main/mcp`)

### Low Priority (Extensions)
- [ ] UI component testing
- [ ] Electron main process testing
- [ ] Platform-specific features
- [ ] Performance benchmarks

## Implementation Guidelines

### 1. Test Structure
- Place test files alongside source files with `.test.ts` extension
- Use descriptive test names that explain the expected behavior
- Group related tests using `describe` blocks

### 2. Mock Strategy
- Use real fetch with mock servers for API testing
- Avoid mocking internal modules unless necessary
- Create reusable test fixtures for common data

### 3. Async Testing
- Always await async operations
- Use proper cleanup in afterEach hooks
- Handle streaming responses correctly

### 4. Type Safety
- Never use `any` type in tests
- Ensure all mocks match actual type signatures
- Use type assertions sparingly and correctly

## Migration from Jest

The project has been successfully migrated from Jest to Vitest for better ESM support and modern tooling:

1. **Key Changes**
   - Replaced Jest configuration with Vitest config
   - Updated test scripts in package.json
   - Fixed import issues with `@ai-sdk/provider-utils/test`
   - Updated test expectations for new data structures

2. **Benefits**
   - Native ESM support
   - Faster test execution
   - Better TypeScript integration
   - Interactive UI for test debugging

## Next Steps

- Tests for the data storage layer and settings persistence.
- Component tests for the parts of the UI that carry logic (the input box, the message list).
- Main-process tests that need Electron: mock `electron` as `src/main/local-embeddings/model2vec.test.ts` does.

## Resources

- [Vitest Documentation](https://vitest.dev/)
- [AI SDK Testing Guide](https://sdk.vercel.ai/docs/testing)
- [Testing Library](https://testing-library.com/)