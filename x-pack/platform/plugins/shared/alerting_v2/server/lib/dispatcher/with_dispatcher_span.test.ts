/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SpanStatusCode } from '@opentelemetry/api';
import {
  AlwaysOnSampler,
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import { withDispatcherSpan } from './with_dispatcher_span';

const mockExporter = new InMemorySpanExporter();
const mockTracer = new TracerProvider({
  spanProcessors: [new SimpleSpanProcessor({ exporter: mockExporter })],
  sampler: new AlwaysOnSampler(),
}).getTracer('test');

jest.mock('@kbn/default-tracer', () => ({
  getDefaultTracer: () => mockTracer,
}));

describe('withDispatcherSpan', () => {
  beforeEach(() => {
    mockExporter.reset();
  });

  it('wraps the callback in an OTel span with the dispatcher attributes', async () => {
    const result = await withDispatcherSpan('commit', async () => 'done');

    expect(result).toBe('done');

    const spans = mockExporter.getFinishedSpans();
    expect(spans).toHaveLength(1);
    expect(spans[0].name).toBe('dispatcher:commit');
    expect(spans[0].attributes).toEqual({
      'kibana.plugin': 'alerting_v2',
      'span.type': 'dispatcher',
    });
    expect(spans[0].status.code).toBe(SpanStatusCode.OK);
  });

  it('rethrows errors and marks the span as failed', async () => {
    await expect(
      withDispatcherSpan('commit', async () => {
        throw new Error('dispatch error');
      })
    ).rejects.toThrow('dispatch error');

    const spans = mockExporter.getFinishedSpans();
    expect(spans).toHaveLength(1);
    expect(spans[0].status).toEqual({ code: SpanStatusCode.ERROR, message: 'dispatch error' });
  });
});
