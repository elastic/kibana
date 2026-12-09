/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  UnitPreviewSampleRequest,
  UnitPreviewSampleResponse,
} from '@kbn/streams-plugin/common';

/**
 * Asks for the records that reach a node of a draft unit. The real client calls the Kibana route;
 * the fixture client answers from scenarios, for stories and tests.
 */
export interface UnitPreviewClient {
  /**
   * Rejects as the repository client does: with the HTTP error of the route, or with an
   * `AbortError` when the signal aborts. `toSampleFailure` reads either.
   */
  sample: (
    request: UnitPreviewSampleRequest,
    options: { signal: AbortSignal }
  ) => Promise<UnitPreviewSampleResponse>;
}
