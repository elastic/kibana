# @kbn/core-user-storage-browser

`core.userStorage` caches personal preferences for one page load. A synchronous `peek(key)` never fetches. Only keys the [server preloads](/src/core/packages/user-storage/server/README.md) can be in the cache before the first read.

**Await `get(key)` before modifying a stored value.** If you append a favorite to an empty list returned by `peek` while the real list is loading, you can overwrite the user's other favorites. The [client](src/user_storage_client.ts) shares concurrent reads of the same key and ignores stale responses after a successful write. Other tabs don't receive these updates.

In React, [useUserStorage](src/use_user_storage.ts) shows the caller's fallback while a lazy read is pending. A failed read leaves `get$` subscribed and reports the error on `getHttpError$()`; `get` rejects and the next read can retry. Check `isAvailable()` before offering save or reset. See the [provider and hook example](/src/core/packages/user-storage/README.md#react-hook).
