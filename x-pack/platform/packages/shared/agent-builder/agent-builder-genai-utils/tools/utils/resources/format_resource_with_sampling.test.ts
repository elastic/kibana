/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EsResourceType } from '@kbn/agent-builder-common';
import { formatResourceWithSampledValues } from './format_resource_with_sampling';
import type { MappingFieldWithStats } from '../sampling';
import type { ResolvedResourceWithSampling } from './resolve_resource_for_esql_with_sampling_stats';

const field = (overrides: Partial<MappingFieldWithStats>): MappingFieldWithStats => ({
  path: 'f',
  type: 'keyword',
  meta: {},
  searchable: true,
  stats: { filledDocCount: 0, emptyDocCount: 0, values: [] },
  ...overrides,
});

const buildResource = (
  fields: MappingFieldWithStats[],
  isTsdb: boolean
): ResolvedResourceWithSampling => ({
  name: 'metrics',
  type: EsResourceType.dataStream,
  fields,
  isTsdb,
});

describe('formatResourceWithSampledValues', () => {
  it('omits is-tsdb attribute when the resource is not TSDB', () => {
    const out = formatResourceWithSampledValues({
      resource: buildResource([field({ path: 'message', type: 'text' })], false),
    });

    expect(out.split('\n')[0]).toBe('<target_resource name="metrics" type="data_stream">');
  });

  it('emits is-tsds="true" attribute when the resource is TSDB', () => {
    const out = formatResourceWithSampledValues({
      resource: buildResource(
        [field({ path: 'host.name', type: 'keyword', tsDimension: true })],
        true
      ),
    });

    expect(out.split('\n')[0]).toBe(
      '<target_resource name="metrics" type="data_stream" is-tsds="true">'
    );
  });

  it('renders tsDimension inline in the bracket segment', () => {
    const out = formatResourceWithSampledValues({
      resource: buildResource(
        [field({ path: 'host.name', type: 'keyword', tsDimension: true })],
        true
      ),
    });

    expect(out).toContain('- host.name [keyword, ts_dimension]');
  });

  it('renders tsMetric inline in the bracket segment', () => {
    const out = formatResourceWithSampledValues({
      resource: buildResource(
        [field({ path: 'system.cpu.pct', type: 'float', tsMetric: 'gauge' })],
        true
      ),
    });

    expect(out).toContain('- system.cpu.pct [float, ts_metric=gauge]');
  });

  it('renders both markers when present, in the order tsDimension then tsMetric', () => {
    const out = formatResourceWithSampledValues({
      resource: buildResource(
        [
          field({
            path: 'mixed.field',
            type: 'long',
            tsDimension: true,
            tsMetric: 'counter',
          }),
        ],
        true
      ),
    });

    expect(out).toContain('- mixed.field [long, ts_dimension, ts_metric=counter]');
  });

  it('renders a plain bracket when no markers are present', () => {
    const out = formatResourceWithSampledValues({
      resource: buildResource([field({ path: '@timestamp', type: 'date' })], false),
    });

    expect(out).toContain('- @timestamp [date]');
  });

  it('includes the stored query when the resource is an ES|QL view', () => {
    const out = formatResourceWithSampledValues({
      resource: {
        ...buildResource([field({ path: 'status', type: 'integer' })], false),
        name: 'logs-proxy-parsed',
        type: EsResourceType.view,
        query: 'FROM logs-* | KEEP status',
      },
    });

    expect(out).toContain('<target_resource name="logs-proxy-parsed" type="view">');
    expect(out).toContain('definition: FROM logs-* | KEEP status');
  });

  it('backtick-escapes field path segments that start with a digit', () => {
    const out = formatResourceWithSampledValues({
      resource: buildResource(
        [field({ path: 'system.cpu.load_average.1m', type: 'float', tsMetric: 'gauge' })],
        true
      ),
    });

    expect(out).toContain('- system.cpu.load_average.`1m` [float, ts_metric=gauge]');
  });

  it('renders dataset settings when the resource is an external dataset', () => {
    const out = formatResourceWithSampledValues({
      resource: {
        name: 'waf_logs',
        type: EsResourceType.dataset,
        fields: [field({ path: '@timestamp', type: 'date' })],
        isTsdb: false,
        datasetResource: 's3://bucket/waf/*.ndjson.gz',
        datasetSettings: {
          partition_spec: 'hour(@timestamp)',
          format: 'json',
          partition_path: '{year}/{month}/{day}/{hour}',
        },
      },
    });

    expect(out).toContain('<target_resource name="waf_logs" type="dataset">');
    expect(out).toContain('resource: s3://bucket/waf/*.ndjson.gz');
    expect(out).toContain('format: json');
    expect(out).toContain('partition_spec: hour(@timestamp)');
    expect(out).toContain('partition_path: {year}/{month}/{day}/{hour}');
  });

  it('does not render dataset settings for a normal index', () => {
    const out = formatResourceWithSampledValues({
      resource: buildResource([field({ path: '@timestamp', type: 'date' })], false),
    });

    expect(out).not.toContain('resource:');
    expect(out).not.toContain('partition_spec:');
    expect(out).not.toContain('format:');
  });
});
