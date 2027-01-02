/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Name of the APM span that traces the Classic RUM search. */
export const CLASSIC_SEARCH_SPAN_NAME = 'get_digital_experience_classic_applications';

/** Name of the APM span that traces the search of the mobile applications. */
export const MOBILE_SEARCH_SPAN_NAME = 'get_digital_experience_mobile_applications';

/** Name of the APM span that traces the EDOT Browser search of the sessions index. */
export const SESSIONS_SEARCH_SPAN_NAME = 'get_digital_experience_otel_applications_from_sessions';

/** Name of the APM span that traces the search of the EDOT Browser applications' p75 vitals. */
export const SESSIONS_VITALS_SEARCH_SPAN_NAME =
  'get_digital_experience_otel_application_vitals_from_sessions';

/** Name of the APM span that traces the search of the session ratings at the saved Apdex thresholds. */
export const SAVED_EXPERIENCE_SEARCH_SPAN_NAME =
  'get_digital_experience_otel_application_saved_experience_from_sessions';

/** Maximum number of applications returned per source. */
export const MAX_APPLICATIONS_PER_SOURCE = 1000;

/** Maximum number of environments listed per application; keeps the bucket count bounded. */
export const MAX_ENVIRONMENTS_PER_APPLICATION = 10;
