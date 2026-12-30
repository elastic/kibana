/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { defineRoute } from '../types';

/** Whether the data of the traces may be tail-sampled. */
export interface TailSamplingStatusResponse {
  /**
   * A Fleet APM integration or the managed tail sampling has tail-based sampling on, so the
   * trace documents are only the traces its policies kept. A standalone APM Server and a
   * collector's sampling are not seen.
   */
  tailSamplingEnabled: boolean;
}

export const tailSamplingStatusRoute = defineRoute<TailSamplingStatusResponse>()({
  endpoint: 'GET /internal/apm/traces/tail_sampling_status',
});
