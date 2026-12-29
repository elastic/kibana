/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * How far either side of a request its trace is looked for: the range APM opens the trace in, and
 * the range the backend spans of the trace are counted in. Backend spans start after the browser's
 * request, and clocks differ, so the range of the request alone would miss some.
 */
export const TRACE_TIME_MARGIN_MS = 5 * 60_000;
