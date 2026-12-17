/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

/**
 * Why a request's trace has no spans of a backend service, which the Network tab and the session's
 * requests tell where there is no trace to open: all the data can say is that none was reported.
 */
export const NO_BACKEND_REASONS = i18n.translate('xpack.digitalExperience.trace.noBackendReasons', {
  defaultMessage:
    'No other service reported a span for it. Its backend may not be instrumented or may not get the trace context from the browser (a request to another origin needs the server to allow the trace headers in CORS), or the spans may have been sampled out or have expired.',
});

/**
 * Why a trace with backend spans is read in Discover instead of APM, which the Network tab and the
 * session's requests tell where they link to Discover: APM opens a trace by a transaction.
 */
export const NOT_IN_APM_REASON = i18n.translate('xpack.digitalExperience.trace.notInApmReason', {
  defaultMessage:
    'APM cannot open this trace, as no service reported a transaction for it, only OpenTelemetry spans.',
});

/**
 * Why a trace APM could open is read in Discover instead, where its request was read from a remote
 * cluster: APM reads this cluster's indices only.
 */
export const REMOTE_CLUSTER_REASON = i18n.translate(
  'xpack.digitalExperience.trace.remoteClusterReason',
  {
    defaultMessage: "It was read from a remote cluster, and APM reads this cluster's traces only.",
  }
);
