# @kbn/core-user-storage-server

Register each preference once in server `setup`. The [service](src/user_storage_service.ts) validates the default against its Zod schema and rejects schemas that accept `undefined` (a browser cache miss) or `null` (a deletion marker). Choose the [scope](/src/core/packages/user-storage/README.md#key-concepts) before shipping: changing it changes where the client looks for existing values.

At start, `core.userStorage.asScoped(request)` binds the client to the authenticated profile. **Check for `null`**: without a `profile_uid` there is no client, not even for global keys. The [HTTP routes](src/routes/index.ts) return `403` in that case.

The [client](src/user_storage_client.ts) stores global preferences under the profile ID and space preferences under `<space>:<profile_uid>`. The space prefix matters because the Saved Object type doesn't add one to the document ID. Keep the Spaces-aware `getScopedClient(request)` when changing this code.

`getForInjection()` batches only `preload: true` keys for [page rendering](/src/core/packages/rendering/server-internal/src/rendering_service.tsx). Reserve this for values needed on first paint; the [browser](/src/core/packages/user-storage/browser/README.md) fetches the rest on demand.
