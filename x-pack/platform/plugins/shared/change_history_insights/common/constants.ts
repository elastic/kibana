/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const CHANGE_HISTORY_INSIGHTS_APP_ID = 'changeHistoryInsights';

export const CHANGE_HISTORY_INSIGHTS_API_BASE_PATH = '/internal/change_history_insights';

export const DEFAULT_INSIGHTS_LIMIT = 10;
export const MAX_INSIGHTS_LIMIT = 25;

export const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Windows shorter than this get `perDay: null` instead of an extrapolated rate. */
export const MIN_DURATION_FOR_RATE_MS = 60 * 60 * 1000;

export const DEFAULT_OBJECT_SEARCH_SIZE = 20;
export const MAX_OBJECT_SEARCH_SIZE = 100;
