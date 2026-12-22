/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

type CapabilityValue = boolean | Record<string, boolean>;

interface RunPermissions {
  runSavedQueries?: CapabilityValue;
  writeLiveQueries?: CapabilityValue;
}

/**
 * Whether the user holds either privilege that can run a query: `runSavedQueries` or
 * `writeLiveQueries`. Mirrors the server, where `writeLiveQueries` is a superset of
 * `runSavedQueries`. This is the privilege check only. To offer a saved query or pack, callers
 * also check read access to it (`readSavedQueries` or `readPacks`); the server still decides
 * whether a run-only user's SQL matches a stored query.
 */
export const canRunStoredQueries = (permissions: RunPermissions): boolean =>
  !!(permissions.runSavedQueries || permissions.writeLiveQueries);
