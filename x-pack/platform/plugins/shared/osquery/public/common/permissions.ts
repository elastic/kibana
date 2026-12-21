/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

interface RunPermissions {
  runSavedQueries?: unknown;
  writeLiveQueries?: unknown;
}

/**
 * Whether the user may run stored content (a saved query or a pack). Mirrors the server, where
 * `writeLiveQueries` is a superset of `runSavedQueries`. Callers still need to check read access
 * to the stored object type (`readSavedQueries` or `readPacks`).
 */
export const canRunStoredQueries = (permissions: RunPermissions): boolean =>
  !!(permissions.runSavedQueries || permissions.writeLiveQueries);
