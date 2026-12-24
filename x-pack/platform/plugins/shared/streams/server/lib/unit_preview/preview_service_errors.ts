/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { StatusError } from '../streams/errors/status_error';
import { parseValidationVerdict } from '../unit_config/validation_verdict';

// How an answer of the preview service becomes a Kibana status is decided in this file. Two
// things are decided elsewhere: a request that never got an answer (network failure or timeout)
// is a 502 from the transport, and the canvas setting being off is a 404 from the route. A status
// used here only reaches the browser if `createServerRoute` has a case for it; without one it
// is answered as 500.
//
// The preview service has no API spec yet. Until it does, this assumes the config distributor's
// conventions: plain text error bodies (answered as `data.detail`), and `{ valid: false, diagnostics }` on the 400 of a draft
// that does not compile. Change the mapping here when the spec says otherwise.

export type PreviewOperation = 'sample' | 'simulate';

const FAILURE_PREFIX: Record<PreviewOperation, string> = {
  sample: 'Failed to sample records for the pipeline preview',
  simulate: 'Failed to simulate the pipeline preview',
};

// The client errors that keep their status: a rejected request (400), an unknown unit or route
// (404), a body that is too large (413) and no free preview slot for the project (429). Each has
// a case in `createServerRoute`. Every other status is a 502. That includes the 401/403 of a
// rejected client certificate: passed through, a 401 logs the browser session out and a 403
// reads as missing Kibana privileges.
const PASSED_THROUGH_STATUSES: ReadonlySet<number> = new Set([400, 404, 413, 429]);

/** 503, only ever for a missing setting: a 503 of the service itself is answered as 502. */
export const previewNotConfiguredError = (): StatusError =>
  new StatusError(
    'The pipeline preview is not configured: xpack.streams.preview.url is not set.',
    503
  );

/** A 2xx whose body is not the JSON object the contract promises. */
export const unreadablePreviewResponseError = (operation: PreviewOperation): StatusError =>
  new StatusError(
    `${FAILURE_PREFIX[operation]}: the service returned a result Kibana cannot read.`,
    502
  );

/**
 * The error for an answer of the preview service that is not a result.
 *
 * Every `StatusError` message is reported to analytics by `createServerRoute`, and what the
 * service says can quote the draft or a record. So the message only names the call and the
 * status, and what the service said travels as `data`, which reaches the browser as
 * `attributes.data` and is not reported.
 */
export const statusErrorFromPreviewResponse = (
  operation: PreviewOperation,
  { status, text }: { status: number; text: string }
): StatusError => {
  if (status === 400) {
    // A draft that does not compile. The diagnostics have the shape a rejected unit save has.
    const verdict = parseValidationVerdict(text);
    if (verdict && !verdict.valid) {
      const error = new StatusError(
        `${FAILURE_PREFIX[operation]}: the draft does not compile.`,
        400
      );
      error.data = { valid: false, diagnostics: verdict.diagnostics };
      return error;
    }
  }

  // The service is deployed before its endpoints are implemented.
  if (status === 501) {
    return new StatusError('The pipeline preview is not available yet.', 501);
  }

  const error = new StatusError(
    `${FAILURE_PREFIX[operation]}: the service answered ${status}.`,
    PASSED_THROUGH_STATUSES.has(status) ? status : 502
  );
  const detail = text.trim();
  if (detail) {
    error.data = { detail };
  }
  return error;
};
