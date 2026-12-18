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

/**
 * The most alerts a `query` request can match. The route rejects a larger selection and updates
 * nothing. The value is the number of alerts that the Alerts table can select.
 */
export const MAX_ALERTS_PER_QUERY_REQUEST = 10_000;

/** The `attributes.code` of the 400 response for a `query` that matches too many alerts. */
export const ALERT_SELECTION_OVER_LIMIT_ERROR_CODE = 'ALERT_SELECTION_OVER_LIMIT';
