/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface Exemplar {
  readonly timestamp: string;
  readonly value: number;
  readonly fields: Readonly<Record<string, unknown>>;
}

/** The span an exemplar was recorded in. APM looks spans up by trace ID and span ID together. */
export interface SpanReference {
  readonly traceId: string;
  readonly spanId: string;
}
