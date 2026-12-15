/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The `error.type` values the SDKs set on a cancelled request, once agreed (rum-dev#70). Requests
 * with one of them are left out of the Network tab and the session summaries behind the
 * Overview's request KPIs; while it is empty a cancellation counts as the network failure it looks
 * like.
 */
export const HTTP_CANCELLED_ERROR_TYPES: readonly string[] = [];
