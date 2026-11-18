# FlowPilot web

Next.js App Router frontend. The home route redirects to `/connections/github`.

See the root [README](../../README.md#github-connections-frontend-fp-003c) for environment,
GitHub App setup, API contracts, local commands and verification limitations.

```text
features/github/
├── api/          # Browser API client and shared sanitized response handling
├── components/   # Screen coordinators, discovery, installation cards and repository views
├── hooks/        # Session, installation and repository state/orchestration
├── mutations/    # Connection/sync mutation options, execution and cache updates
├── queries/      # Scoped query keys, options and authenticated request lifecycle
├── server/       # Initial session rendering and OAuth navigation bridge
└── __tests__/    # Feature unit tests
```

- `components/feedback`: reusable `PageLoading` skeletons and `FeedbackMessage` error/success
  notices. Features own message selection, request state and retry actions.
- `components/providers/QueryProvider.tsx` and `lib/query`: memory-only TanStack Query setup.
- `config`: server-only proxy and public App-link configuration.
- `app/api/auth/github`: OAuth navigation handlers; remaining API requests use the rewrite.
- `tests/e2e`: Playwright UI and Next/Nest/PostgreSQL integration tests with mocked GitHub.
- `@flowpilot/contracts`: type-only public DTOs shared with the API.

React component names and filenames use PascalCase, such as `GitHubConnections.tsx`.
Next.js convention files retain their required names (`page.tsx`, `layout.tsx`, etc.).

`WorkspaceConnections` owns connection orchestration and passes data/actions to
`InstallationDiscovery`. `RepositoryPanel` owns repository request feedback and pagination;
`RepositoryList` renders its rows. These presentational children do not create queries or
mutation state, so splitting the views preserves the existing request lifecycle.

The initial session is fetched directly from NestJS during server rendering under Suspense.
Only session cookies are forwarded; only the public session DTO is hydrated. Each server
render gets its own query client. Anonymous requests without session cookies need no API call;
401 renders sign-in, while upstream failures render a sanitized error with a retry link.
Installation/repository reads remain in the browser, where queries share request state and
cache data by user, workspace and session expiry. Session freshness is 15 seconds; other reads
use 30 seconds. Only stale sessions refetch on window visibility/focus; automatic retries,
reconnect refetching and installation/repository focus refetching are disabled. Logout/expiry
cancels queries and removes protected caches. Late mutation results check the active session;
late synchronization results also check that the installation remains connected.
No cache is persisted in browser storage. Expensive discovery and mutations stay explicit.
Connection and repository mutation options live in `mutations/`; hooks own React state,
interaction guards and named actions. The small logout mutation remains in the session hook.

Browser tests bootstrap real fixture sessions because browser request interception cannot
mock the initial server-side session fetch. The API test fixture can delay an invalid session
to exercise streaming; it still uses the real session guard. OAuth response translation stays
in its two Route Handlers; other API calls continue to use the existing rewrite.

Run `pnpm --filter web dev`, `pnpm --filter web test`, or `pnpm --filter web test:e2e`
from the repository root. Browser tests need the isolated PostgreSQL service and Chrome
(or `PLAYWRIGHT_CHANNEL=chromium` after installing Playwright Chromium).
