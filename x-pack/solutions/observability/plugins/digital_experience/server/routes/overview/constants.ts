/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Name of the APM span that traces the Overview searches. */
export const OVERVIEW_SEARCH_SPAN_NAME = 'get_digital_experience_otel_overview';

/** Name of the APM span that traces the KPI searches over the session summaries. */
export const OVERVIEW_SESSIONS_KPIS_SPAN_NAME =
  'get_digital_experience_otel_overview_sessions_kpis';

/** Name of the APM span that traces the Session Apdex search over the session summaries. */
export const OVERVIEW_SESSIONS_APDEX_SPAN_NAME =
  'get_digital_experience_otel_overview_sessions_apdex';

/** Name of the APM span that traces the web vitals search over the session summaries. */
export const OVERVIEW_SESSIONS_WEB_VITALS_SPAN_NAME =
  'get_digital_experience_otel_overview_sessions_web_vitals';
