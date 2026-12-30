# User Storage

Use User Storage for small, per-user preferences that should survive a cache clear or a switch to another device. [Register a key on the server](/src/core/packages/user-storage/server/README.md) with a Zod schema, default and scope. The [browser client](/src/core/packages/user-storage/browser/README.md) fetches values on demand unless the key opts into preloading.

**A user profile is required.** Without a `profile_uid`, the server can't create a scoped client. The browser uses caller-supplied fallbacks and rejects writes locally. See [missing profiles](#no-fallback-for-missing-profile_uid) and [alternatives](#adjacent-systems).

## When to use it

Plugins used to handle serialization, validation and scoping independently in `localStorage`. Use a registered key when losing that state on another device would surprise the user. Examples include:

- **Navigation customization** — reorder, hide, and group nav items per user, per space.
- **Per-user timezone or locale** — override the space-level default without affecting other users.
- **Query language preference** (KQL / Lucene / ES|QL).
- **"Remember last space"** — return to the last space on login.
- **Favorited time ranges** — a small per-user preference list.

Per-space user state where the same user may want different settings in different spaces is the natural fit for `scope: 'space'`. Cross-space user preferences fit `scope: 'global'`.

### Adjacent systems

| If the data is… | Use | Why |
|---|---|---|
| Ephemeral UI state — panel widths, collapsed/expanded states, sort orders, view-mode toggles, tour completions, callout dismissals | **`localStorage`** | Trivially re-set; no real cost when lost. Doesn't need to follow the user across devices. |
| Identity / personalization that might follow the user across Elastic Cloud products — dark mode, avatar | **ES User Profile** | ES enforces per-user isolation; field set is small and stable. The right home for portable identity data, not for arbitrary plugin-owned state. |
| Space-wide or cluster-wide admin-set defaults, *not* per-user | **[Advanced Settings (`uiSettings`)](/docs/extend/tutorials/ui-settings.md)** | Admin-managed and shared by all users in a space or cluster; can be enforced via `kibana.yml` overrides. No user dimension — see [Deciding between Advanced Settings and User Storage](#deciding-between-advanced-settings-and-user-storage). |
| Shared / multi-user data | **Saved Objects** | Has its own visibility and sharing model. |
| Large blobs (>~few KB) | **file service** | Saved Objects are not blob storage. |
| Frequently-changing high-volume telemetry | **analytics** | Persisting every event in a per-user SO is the wrong shape. |
| Settings that must work for unauthenticated users | **`localStorage`** | User Storage requires a `profile_uid`; there is no anonymous fallback today. |

## Deciding between Advanced Settings and User Storage

Both store configuration-like values, so the two are easy to confuse. The deciding question is **who owns the value**: an Advanced Setting (`uiSettings`) is a single value per space (or global) shared by everyone, whereas a User Storage key is owned independently by each user.

**Reach for Advanced Settings when:**

- The value applies to everyone in a space or cluster — an admin-managed default.
- An operator may need to enforce or lock the value (`uiSettings.overrides` in `kibana.yml`).
- It must be readable by requests without a logged-in user (API-key or anonymous access).
- You want the built-in Stack Management editing UI.

**Reach for User Storage when:**

- The value is personal — each user sets their own without affecting others.
- It should follow the user across spaces (`scope: 'global'`) or vary per space (`scope: 'space'`).
- You're replacing scattered `localStorage` usage with a server-backed, schema-validated store that survives device switches and cache clears.

Three differences are worth weighing before choosing User Storage:

- **No enforcement.** There is no equivalent of `uiSettings.overrides`; admins cannot pin a value for all users. If you need an enforced default *and* a per-user override, you need both systems.
- **Requires a `profile_uid`.** Without a profile, `asScoped` returns `null` and the browser can only use local fallbacks. Advanced Settings have no profile requirement.
- **Reads aren't synchronous by default.** Advanced Settings are ready at first paint. Only `preload: true` User Storage keys can be read from the cache that early (see [Preloaded values](#key-concepts)).

> **Migrating an existing Advanced Setting is a behavior change.** Moving a setting from `uiSettings` to User Storage turns one shared value into per-user values — it is not a drop-in swap. Plan for the semantic shift, the loss of central enforcement, and a transition path for existing values.

## Quickstart

Register a key in your plugin's server `setup`, then read and write it in the browser with the `useUserStorage` hook.

```typescript
// server/plugin.ts
import { z } from '@kbn/zod/v4';
import type { Plugin, CoreSetup } from '@kbn/core/server';

export class MyPlugin implements Plugin {
  public setup(core: CoreSetup) {
    core.userStorage.register({
      'myPlugin:tour-dismissed': {
        schema: z.boolean(),
        defaultValue: false,
        scope: 'global',
      },
    });
  }
  public start() {}
}
```

```tsx
// public — wrap your app once, then read/write anywhere beneath it
import type { CoreStart } from '@kbn/core/public';
import { UserStorageProvider, useUserStorage, useUserStorageClient } from '@kbn/core-user-storage-browser';

const App = ({ core }: { core: CoreStart }) => (
  <UserStorageProvider userStorage={core.userStorage}>
    <TourCallout />
  </UserStorageProvider>
);

const TourCallout = () => {
  const [dismissed, setDismissed] = useUserStorage<boolean>('myPlugin:tour-dismissed');
  const client = useUserStorageClient();
  // Don't flash a previously dismissed tour while the lazy read is pending.
  if (!client.isAvailable() || dismissed !== false) return null;
  return <button onClick={() => setDismissed(true)}>Got it</button>;
};
```

## Key concepts

**Registration.** Every key must be registered at server setup with a Zod schema, a default value, and a scope. The server client throws for an unregistered key; the HTTP routes translate that error to `400`. For a registered key with no stored value, the server returns the registered default. Each key may only be registered once across all plugins — duplicate registrations throw at boot.

**Scope.** A key is scoped either to a single space or globally across spaces:

- `'space'` — the value is stored per `(profile_uid, space_id)`. Use this for state that is meaningfully per-space (e.g. per-solution side-nav customization).
- `'global'` — the value is stored per `profile_uid`, ignoring the active space. Use this for cross-space user preferences (e.g. a one-time tour dismissal).

Once you pick a scope for a key, changing it later is a breaking change for users with existing values. Choose deliberately.

**Schema validation.** The Zod schema runs at three points:

1. At registration, against the `defaultValue` (catches drift between the default and the schema at boot).
2. At every `set`, against the incoming value (rejects invalid writes with `400`).
3. At every `get`, against the stored value. If the stored value fails to parse — usually because the schema has been narrowed since the value was written — the registered default is returned and a warning is logged. You can therefore tighten a schema without writing a migration, but consumers should treat the resulting value reset as a possible UX outcome.

**Preloaded values.** By default, browser-side reads are **lazy**. When User Storage is available, the first `get(key)` or subscription to `get$(key)` on a cache miss triggers `GET /internal/user_storage/{key}`. `peek(key)` never fetches — it returns `undefined` (or the caller's fallback) until the cache is populated. Await `get(key)` for the resolved value (see [Browser API](#browser-api)).

For keys on the critical rendering path, opt in to **eager injection** by setting `preload: true` in the key's `UserStorageDefinition`. Core then calls `getForInjection()` during server-side rendering and embeds only the opted-in keys into `<kbn-injected-metadata>` under `userStorage.values`, so those values are available synchronously (via `peek`) before the first React render without any in-browser fetch.

## Server API

### `register(definitions)`

Register from your plugin's server-side `setup` lifecycle. The same `register()` call can include multiple keys with different schemas, scopes, and preload settings.

```typescript
import { z } from '@kbn/zod/v4';
import type { Plugin, CoreSetup } from '@kbn/core/server';

export class MyPlugin implements Plugin {
  public setup(core: CoreSetup) {
    core.userStorage.register({
      'myPlugin:nav-layout': {
        schema: z.object({
          hidden: z.array(z.string()),
          order: z.array(z.string()),
        }),
        defaultValue: { hidden: [], order: [] },
        scope: 'space',
        preload: true, // embed in HTML at first paint; needed on the critical render path
      },
      'myPlugin:tour-dismissed': {
        schema: z.boolean(),
        defaultValue: false,
        scope: 'global',
        // preload omitted — lazy-loaded on first access
      },
    });
  }

  public start() {}
}
```

Registration rejects top-level Zod schemas that accept **`null`** (reserved as the removal tombstone in saved objects) or **`undefined`** (reserved for "no cached value" on the client, and unreliable over JSON since `JSON.stringify({ value: undefined })` drops the `value` key).

### `asScoped(request)`

`coreStart.userStorage.asScoped(request)` synchronously returns a client whose methods are asynchronous. It binds the client to the authenticated user behind the `KibanaRequest`. It returns `null` when the request has no `profile_uid` (typically API-key authentication or anonymous pages); always check.

```typescript
const client = coreStart.userStorage.asScoped(request);
if (!client) {
  return response.forbidden({ body: { message: 'User profile not available' } });
}

const layout = await client.get<NavLayout>('myPlugin:nav-layout');

await client.set('myPlugin:nav-layout', { hidden: ['discover'], order: [] });
await client.remove('myPlugin:tour-dismissed'); // resets the key to its default
```

Successful server reads return the user override or registered default, never `undefined`. Writes are validated against the registered schema and reject with a Zod error on mismatch.

See the [server client contract](/src/core/packages/user-storage/common/src/types.ts) for the registered key and value types.

| Method | Returns | Notes |
|---|---|---|
| `get<T>(key)` | `Promise<T>` | User override or registered default. |
| `set<T>(key, value)` | `Promise<T>` | Validates, persists, resolves to the validated value. |
| `remove(key)` | `Promise<void>` | Clears the user override; the key falls back to its default. |
| `getForInjection()` | `Promise<Record<string, unknown>>` | Resolves all `preload: true` keys at once. Used by the rendering service; see below. |

### Server-side read for rendering

`getForInjection()` is how preloaded values reach the browser synchronously. The core rendering service calls it for you during SSR — you do not call it from a route — but the same `asScoped(request)` client is the entry point whenever you need a user's value on the server (for example, to seed a server-rendered page or to make a server-side decision based on a preference):

```typescript
// Inside a request handler, resolve the user's preference server-side.
const client = coreStart.userStorage.asScoped(request);
const layout = client
  ? await client.get<NavLayout>('myPlugin:nav-layout')
  : defaultNavLayout; // no profile_uid — fall back to the default
```

Because `myPlugin:nav-layout` was registered with `preload: true`, the rendering service also embeds its resolved value into the initial HTML, so the browser cache is warm before the first React render — no extra fetch on the client.

### HTTP routes

The browser client calls these [internal routes](/src/core/packages/user-storage/server/src/routes/index.ts) for you:

| Method | Path | Body | Returns |
|---|---|---|---|
| `GET`  | `/internal/user_storage/{key}` | — | `{ value }` — the stored value or registered default |
| `PUT`  | `/internal/user_storage/{key}` | `{ value }` | `{ value }` after validation, `400` on invalid input |
| `DELETE` | `/internal/user_storage/{key}` | — | `200` on success |

All three return `403` when the request has no `profile_uid`.

## Browser API

Both `setup` and `start` expose the same [browser client](/src/core/packages/user-storage/browser/src/user_storage_service.ts) on `core.userStorage`.

| Method | Returns | Notes |
|---|---|---|
| `isAvailable()` | `boolean` | Whether User Storage is available for the current user (`false` for anonymous / no-`profile_uid` users, or when the auth realm denies access). A single condition gates both read preloading and writes. Static for the lifetime of a page load. Check this — not user profile state — before offering save/delete UI. When `false`, reads resolve to their `defaultValue` without a request and writes reject locally. |
| `peek<T>(key, default?)` | `T \| undefined` | Pure, synchronous cache read; never fetches, never `await`s. Safe in React render, and the right choice for `preload: true` keys (when preloading is available) or any best-effort snapshot where you don't want to trigger a fetch. Never use as the base of a write for a lazy key. |
| `get<T>(key, default?)` | `Promise<T \| undefined>` | Safe, resolved read: resolves once the effective value is known, awaiting a lazy fetch if needed. Rejects if the fetch fails. Use this as the read half of a read-modify-write. |
| `get$<T>(key, default?)` | `Observable<T \| undefined>` | Cache snapshot, then every future value for the key (hydration and writes). The first emission may be a temporary default for a non-preloaded key; a failed fetch neither errors nor completes the stream — subscribers stay on the default (see `getHttpError$`). |
| `set<T>(key, value)` | `Promise<T>` | `PUT`; caches the server-validated value on success. Last-write-wins. Rejects without a request when `isAvailable()` is `false`. |
| `remove(key)` | `Promise<void>` | `DELETE`; clears the cached override. Rejects without a request when `isAvailable()` is `false`. |
| `getHttpError$()` | `Observable<Error>` | Errors from `set` / `remove` / lazy-fetch calls — the only channel for a silent `get$` fetch failure. |

```typescript
if (core.userStorage.isAvailable()) {
  const layout = await core.userStorage.get<NavLayout>('myPlugin:nav-layout', defaultLayout);
  await core.userStorage.set('myPlugin:nav-layout', nextLayout);
  await core.userStorage.remove('myPlugin:tour-dismissed');
}
```

Use `peek` during render when a snapshot is enough. After `remove`, even a preloaded key is absent from the browser cache. `peek` returns the caller's fallback or `undefined` until the next `get` or new `get$` subscription fetches the registered default.

**Read-modify-write.** Don't build a mutation on top of `peek()` for a lazy key — the cache may not be hydrated yet, and computing the next value from an unhydrated default can silently overwrite a user's existing stored data. Await `get()`, then `set()`:

```typescript
const stored = await core.userStorage.get<StoredPresets>(
  'myPlugin:date-range-presets',
  DEFAULT_STORED_PRESETS
);

if (alreadyHasPreset(stored, preset)) {
  return; // no-op
}

await core.userStorage.set('myPlugin:date-range-presets', {
  ...stored,
  presets: [...stored.presets, preset],
});
```

The observables drive live updates and centralized error handling:

```typescript
core.userStorage.get$<NavLayout>('myPlugin:nav-layout').subscribe((layout) => {
  // emits the cached value (or undefined) on subscribe, again when a lazy fetch lands,
  // and again on every successful set/remove for this key
});

core.userStorage.getHttpError$().subscribe((err) => {
  // fires when a set/remove/lazy-fetch HTTP call fails — wire to a toast / telemetry
});
```

### React hook

Wrap the component tree that needs User Storage in a `<UserStorageProvider>`. The hook throws a clear error if no provider is mounted in the tree.

```tsx
import type { CoreStart } from '@kbn/core/public';
import {
  UserStorageProvider,
  useUserStorage,
  useUserStorageClient,
} from '@kbn/core-user-storage-browser';

// In your application's mount root:
const App = ({ core }: { core: CoreStart }) => (
  <UserStorageProvider userStorage={core.userStorage}>
    <NavLayoutEditor />
  </UserStorageProvider>
);

// In a component — the nav-customization example:
interface NavLayout {
  hidden: string[];
  order: string[];
}

const NavLayoutEditor = () => {
  const [layout, setLayout] = useUserStorage<NavLayout>('myPlugin:nav-layout', {
    hidden: [],
    order: [],
  });

  const client = useUserStorageClient();
  if (!client.isAvailable()) return null;

  return (
    <button onClick={() => setLayout({ ...layout, hidden: [...layout.hidden, 'discover'] })}>
      Hide Discover
    </button>
  );
};
```

`useUserStorage(key, defaultValue?)` returns `[value, setter]`. `value` re-renders on every cache change; the setter persists via HTTP and refreshes the cache on success. Inline `defaultValue` object literals are compared structurally so they do not re-subscribe on every render.

When User Storage is available, `preload: true` makes `myPlugin:nav-layout` available on the first render. For a lazy key, `value` is the caller's fallback (or `undefined`) until the background fetch resolves, and stays that way if the fetch fails. Await `client.get()` when you need the resolved stored value, or subscribe to `client.getHttpError$()` to observe a failed read.

To reset a key or observe HTTP errors, get the client at the top level of your component:

```tsx
const client = useUserStorageClient();

const onResetTour = async () => {
  const key = 'myPlugin:tour-dismissed';
  await client.remove(key);
  // Removing clears the cache. Fetch the registered default for mounted subscribers.
  await client.get(key);
};
```

## Testing

Browser tests can use `@kbn/core-user-storage-browser/mocks`. In server plugin tests, use the `userStorage` mock on Core's start contract.

```tsx
// Browser:
import { userStorageServiceMock } from '@kbn/core-user-storage-browser/mocks';

const userStorage = userStorageServiceMock.createStartContract();
userStorage.peek.mockReturnValue({ hidden: ['discover'], order: [] });

render(
  <UserStorageProvider userStorage={userStorage}>
    <ComponentUnderTest />
  </UserStorageProvider>
);
```

```typescript
// Server:
import { coreMock } from '@kbn/core/server/mocks';

const { userStorage } = coreMock.createStart();
userStorage.asScoped.mockReturnValue({
  get: jest.fn().mockResolvedValue({ hidden: ['discover'], order: [] }),
  getForInjection: jest.fn().mockResolvedValue({}),
  set: jest.fn(async (_key, value) => value),
  remove: jest.fn().mockResolvedValue(undefined),
});
```

The browser mock's `createStartContract()` returns a fully-mocked `IUserStorageClient` where every method is a `jest.fn()`. Override individual methods with `mockReturnValue` / `mockResolvedValue` per test.

## Caveats and gotchas

### No fallback for missing `profile_uid`

If your feature must work for users without a profile (anonymous pages, API-key auth), do not depend on User Storage. Check `core.userStorage.isAvailable()` before offering save/delete UI — for these users it's `false`, the browser cache will be empty, reads resolve to their `defaultValue` without a request, and writes reject locally (no HTTP round-trip). Either layer over `localStorage` for those cases or design the feature so missing User Storage is acceptable (e.g. fall back to defaults).

### Single-tab consistency

The browser caches preloaded values and subsequent reads and writes in the current tab. A change in another tab does not refresh an already cached value. Reload to see it.

### No optimistic updates

`set()` does **not** update the cache until the HTTP write succeeds. If your UI needs immediate visual feedback during the in-flight write, manage that intermediate state at the component level — e.g. with a separate "pending value" piece of `useState` — and only commit to the User Storage value on success.

### Schema migrations

There is no built-in migration framework. To evolve a schema:

- **Widening** (e.g. adding an optional field) is safe — old values still parse.
- **Narrowing** (e.g. tightening a regex, changing required fields) makes the server return the registered default and log a warning for values that no longer parse. Reading does not rewrite the stored document. A subsequent save can overwrite the old value.
- For non-trivial migrations, register a new key (`myPlugin:nav-layout-v2`), copy values lazily on read, and deprecate the old key.

### Don't store secrets

User Storage values are persisted in unencrypted system Saved Objects. Treat them as user-readable; do not persist tokens, credentials, or anything that should be encrypted at rest.
