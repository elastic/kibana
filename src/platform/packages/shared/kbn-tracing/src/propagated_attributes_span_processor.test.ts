/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { context } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import {
  AlwaysOnSampler,
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import { withActiveSpan, withPropagatedSpanAttributes } from '@kbn/tracing-utils';
import { PropagatedAttributesSpanProcessor } from './propagated_attributes_span_processor';

describe('PropagatedAttributesSpanProcessor', () => {
  let cm: AsyncLocalStorageContextManager;

  beforeAll(() => {
    cm = new AsyncLocalStorageContextManager().enable();
    context.setGlobalContextManager(cm);
  });

  afterAll(() => {
    cm.disable();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const setupTracer = () => {
    const exporter = new InMemorySpanExporter();
    const provider = new TracerProvider({
      spanProcessors: [
        new PropagatedAttributesSpanProcessor(),
        new SimpleSpanProcessor({ exporter }),
      ],
      sampler: new AlwaysOnSampler(),
    });
    return { tracer: provider.getTracer('test'), exporter };
  };

  it('stamps propagated attributes onto detached async child spans within the ttl', async () => {
    const { tracer, exporter } = setupTracer();
    let detachedWork!: Promise<void>;

    withActiveSpan(
      'kibana.plugin.start',
      { tracer, attributes: { 'kibana.plugin.id': 'fleet' } },
      () => {
        withPropagatedSpanAttributes(
          { 'kibana.plugin.id': 'fleet', 'kibana.plugin.lifecycle': 'start' },
          () => {
            detachedWork = Promise.resolve().then(() => {
              tracer.startSpan('indices.create').end();
            });
          },
          { ttlMs: 120_000 }
        );
      }
    );

    await detachedWork;

    const esSpan = exporter.getFinishedSpans().find((span) => span.name === 'indices.create');
    expect(esSpan?.attributes).toMatchObject({
      'kibana.plugin.id': 'fleet',
      'kibana.plugin.lifecycle': 'start',
    });
  });

  it('does not overwrite attributes explicitly set on the child span', () => {
    const { tracer, exporter } = setupTracer();

    withPropagatedSpanAttributes(
      { 'kibana.plugin.id': 'outer', 'kibana.plugin.lifecycle': 'start' },
      () => {
        tracer.startSpan('child', { attributes: { 'kibana.plugin.id': 'inner' } }).end();
      }
    );

    const child = exporter.getFinishedSpans()[0];
    expect(child.attributes).toMatchObject({
      'kibana.plugin.id': 'inner',
      'kibana.plugin.lifecycle': 'start',
    });
  });

  it('stops stamping detached spans after ttlMs expires even inside nested spans', async () => {
    const { tracer, exporter } = setupTracer();
    let now = 10_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);

    let runLater!: () => void;
    withActiveSpan('kibana.plugin.start', { tracer }, () => {
      withPropagatedSpanAttributes(
        { 'kibana.plugin.id': 'taskManager', 'kibana.plugin.lifecycle': 'start' },
        () => {
          const captured = context.active();
          runLater = () => {
            context.with(captured, () => {
              withActiveSpan('background.poll', { tracer }, () => {
                tracer.startSpan('search').end();
              });
            });
          };
        },
        { ttlMs: 60_000 }
      );
    });

    now = 100_000;
    runLater();

    const searchSpan = exporter.getFinishedSpans().find((span) => span.name === 'search');
    expect(searchSpan?.attributes['kibana.plugin.id']).toBeUndefined();
    expect(searchSpan?.attributes['kibana.plugin.lifecycle']).toBeUndefined();
  });
});
