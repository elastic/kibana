/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { KibanaResponseFactory } from '@kbn/core-http-server';
import { PrometheusSerializer } from '@opentelemetry/exporter-prometheus';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { MeterProvider } from '@opentelemetry/sdk-metrics';
import { PrometheusExporter } from './prometheus_exporter';

const createResponseFactory = () => {
  const factory = {
    ok: jest.fn(),
    noContent: jest.fn(),
    customError: jest.fn(),
  };
  return { factory, res: factory as Partial<KibanaResponseFactory> as KibanaResponseFactory };
};

describe('PrometheusExporter', () => {
  let meterProvider: MeterProvider | undefined;

  afterEach(async () => {
    await meterProvider?.shutdown();
    meterProvider = undefined;
    PrometheusExporter.destroy();
    jest.restoreAllMocks();
  });

  const createMeterProvider = (exporter: PrometheusExporter) => {
    meterProvider = new MeterProvider({
      readers: [exporter],
      resource: resourceFromAttributes({ 'service.name': 'kibana-test' }),
    });
    return meterProvider;
  };

  it('returns the same instance until destroyed', () => {
    const exporter = PrometheusExporter.get();
    expect(PrometheusExporter.get()).toBe(exporter);

    PrometheusExporter.destroy();
    expect(PrometheusExporter.get()).not.toBe(exporter);
  });

  it('responds with the recorded metrics in the Prometheus text format', async () => {
    const exporter = PrometheusExporter.get();
    const counter = createMeterProvider(exporter)
      .getMeter('test-scope')
      .createCounter('test_requests', { description: 'Counts test requests' });
    counter.add(3, { outcome: 'success' });

    const { factory, res } = createResponseFactory();
    await exporter.exportMetrics(res);

    expect(factory.customError).not.toHaveBeenCalled();
    expect(factory.ok).toHaveBeenCalledTimes(1);
    const [{ body }] = factory.ok.mock.calls[0];
    expect(body).toContain('target_info{service_name="kibana-test"');
    expect(body).toContain('# HELP test_requests_total Counts test requests');
    expect(body).toContain('# TYPE test_requests_total counter');
    expect(body).toMatch(/test_requests_total\{outcome="success",otel_scope_name="test-scope"\} 3/);
  });

  it('keeps counters cumulative across scrapes', async () => {
    const exporter = PrometheusExporter.get();
    const counter = createMeterProvider(exporter)
      .getMeter('test-scope')
      .createCounter('test_requests');

    counter.add(1);
    await exporter.exportMetrics(createResponseFactory().res);

    counter.add(2);
    const { factory, res } = createResponseFactory();
    await exporter.exportMetrics(res);

    const [{ body }] = factory.ok.mock.calls[0];
    expect(body).toMatch(/test_requests_total\{otel_scope_name="test-scope"\} 3/);
  });

  it('responds with no content when the serialized output is empty', async () => {
    const exporter = PrometheusExporter.get();
    createMeterProvider(exporter);
    jest.spyOn(PrometheusSerializer.prototype, 'serialize').mockReturnValue('');

    const { factory, res } = createResponseFactory();
    await exporter.exportMetrics(res);

    expect(factory.noContent).toHaveBeenCalledTimes(1);
    expect(factory.ok).not.toHaveBeenCalled();
  });

  it('responds with a 500 when the collection reports errors', async () => {
    const exporter = PrometheusExporter.get();
    createMeterProvider(exporter);
    const collectionResult = await exporter.collect();
    jest
      .spyOn(exporter, 'collect')
      .mockResolvedValue({ ...collectionResult, errors: [new Error('producer failed')] });

    const { factory, res } = createResponseFactory();
    await exporter.exportMetrics(res);

    expect(factory.customError).toHaveBeenCalledWith({
      statusCode: 500,
      body: 'PrometheusExporter: Metrics collection errors Error: producer failed',
    });
  });

  it('responds with a 500 when the collection throws', async () => {
    const exporter = PrometheusExporter.get();

    const { factory, res } = createResponseFactory();
    await exporter.exportMetrics(res);

    expect(factory.customError).toHaveBeenCalledWith({
      statusCode: 500,
      body: {
        message: expect.stringContaining('PrometheusExporter: Failed to export metrics'),
      },
    });
  });
});
