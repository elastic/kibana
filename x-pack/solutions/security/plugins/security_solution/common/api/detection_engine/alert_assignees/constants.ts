/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The most assignees a `query` request can add or remove. The update script carries both lists to
 * every matched alert and the prefetch makes one query clause for each entry to add.
 * This is a limit of the HTTP API. `MAX_ASSIGNEES_PER_OPERATION` says how many assignees a
 * workflow event carries, which is a different rule, so the two values change on their own.
 */
export const MAX_ASSIGNEES_PER_REQUEST = 100;
