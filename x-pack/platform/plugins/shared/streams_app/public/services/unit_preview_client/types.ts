/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  UnitPreviewSampleRequest,
  UnitPreviewSampleResponse,
  UnitPreviewSimulateRequest,
  UnitPreviewSimulateResponse,
} from '@kbn/streams-plugin/common';

/**
 * Asks for the records that reach a node of a draft unit, and for what the node's steps do with
 * them. The real client calls the Kibana routes; the fixture client answers from scenarios, for
 * stories and tests.
 *
 * Both calls reject as the repository client does: with the HTTP error of the route, or with an
 * `AbortError` when the signal aborts. `toPreviewFailure` reads either.
 */
export interface UnitPreviewClient {
  sample: (
    request: UnitPreviewSampleRequest,
    options: { signal: AbortSignal }
  ) => Promise<UnitPreviewSampleResponse>;
  /** Takes the records as `sample` returned them. */
  simulate: (
    request: UnitPreviewSimulateRequest,
    options: { signal: AbortSignal }
  ) => Promise<UnitPreviewSimulateResponse>;
}
