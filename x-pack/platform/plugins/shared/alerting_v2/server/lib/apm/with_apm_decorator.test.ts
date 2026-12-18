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
import { withApm as withApmDecorator } from './with_apm_decorator';

const mockExporter = new InMemorySpanExporter();
const mockTracer = new TracerProvider({
  spanProcessors: [new SimpleSpanProcessor({ exporter: mockExporter })],
  sampler: new AlwaysOnSampler(),
}).getTracer('test');

jest.mock('@kbn/default-tracer', () => ({
  getDefaultTracer: () => mockTracer,
}));

const withApm = withApmDecorator('test_client');

class TestClient {
  @withApm
  async doWork(): Promise<string> {
    return 'done';
  }

  @withApm
  async fail(): Promise<never> {
    throw new Error('decorated error');
  }
}

describe('withApm decorator', () => {
  const client = new TestClient();

  beforeEach(() => {
    mockExporter.reset();
  });

  it('wraps an async method in an OTel span named after the method', async () => {
    const result = await client.doWork();

    expect(result).toBe('done');

    const spans = mockExporter.getFinishedSpans();
    expect(spans).toHaveLength(1);
    expect(spans[0].name).toBe('doWork');
    expect(spans[0].attributes).toEqual({
      'kibana.plugin': 'alerting_v2',
      'span.type': 'test_client',
    });
    expect(spans[0].status.code).toBe(SpanStatusCode.OK);
  });

  it('propagates errors from the decorated method and marks the span as failed', async () => {
    await expect(client.fail()).rejects.toThrow('decorated error');

    const spans = mockExporter.getFinishedSpans();
    expect(spans).toHaveLength(1);
    expect(spans[0].status).toEqual({
      code: SpanStatusCode.ERROR,
      message: 'decorated error',
    });
  });
});
