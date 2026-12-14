/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { withAlertingV2Span } from '../apm/with_alerting_v2_span';

export async function withDispatcherSpan<T>(name: string, cb: () => Promise<T>): Promise<T> {
  return withAlertingV2Span(
    `dispatcher:${name}`,
    { attributes: { 'span.type': 'dispatcher' } },
    () => cb()
  );
}
