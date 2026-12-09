/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// A hidden data stream owned by Elasticsearch, which creates it on the first write. Its mappings,
// settings and retention live in `context-engine-session-memory.json` in Elasticsearch, so Kibana
// registers no template for it. Elasticsearch also grants each user read access to their own
// documents in it, see `ContextEngineSessionImplicitPrivilegesProvider`.
export const SESSION_MEMORY_DATA_STREAM = '.context-engine-session-memory';
