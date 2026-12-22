/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createEmulatorFetch } from '../../../emulator/fetch/create_emulator_fetch';
import { isAwsJsonDocument } from '../../../emulator/protocols/aws_json/aws_json';
import type { SmithyModel } from './smithy_model';
import { toAwsJsonDocument } from './to_aws_json_document';

const NS = 'example.metrics';
const id = (name: string) => `${NS}#${name}`;
const ref = (name: string) => ({ target: name.includes('#') ? name : id(name) });
const required = { 'smithy.api#required': {} };

// Shaped like CloudWatch: awsJson1_0 with SigV4, errors and a blob output.
const model: SmithyModel = {
  smithy: '2.0',
  shapes: {
    [id('Metrics_20240101')]: {
      type: 'service',
      version: '2024-01-01',
      operations: [ref('GetMetricData'), ref('GetWidget')],
      traits: {
        'aws.api#service': { sdkId: 'Metrics', endpointPrefix: 'metrics' },
        'aws.auth#sigv4': { name: 'metrics' },
        'aws.protocols#awsJson1_0': {},
      },
    },
    [id('GetMetricData')]: {
      type: 'operation',
      input: ref('GetMetricDataInput'),
      output: ref('GetMetricDataOutput'),
      errors: [ref('InvalidNextToken'), ref('LimitExceeded')],
    },
    [id('GetMetricDataInput')]: {
      type: 'structure',
      members: {
        MetricName: { target: 'smithy.api#String', traits: required },
        Period: {
          target: 'smithy.api#Integer',
          traits: { 'smithy.api#range': { min: 1 }, 'smithy.api#jsonName': 'period' },
        },
        Threshold: { target: 'smithy.api#Double' },
        NextToken: { target: 'smithy.api#String' },
      },
    },
    [id('GetMetricDataOutput')]: {
      type: 'structure',
      members: {
        Values: { target: id('Values') },
        Timestamp: { target: 'smithy.api#Timestamp' },
      },
    },
    [id('Values')]: { type: 'list', member: ref('smithy.api#Double') },
    [id('GetWidget')]: { type: 'operation', output: ref('GetWidgetOutput') },
    [id('GetWidgetOutput')]: {
      type: 'structure',
      members: { Image: { target: 'smithy.api#Blob' } },
    },
    [id('InvalidNextToken')]: {
      type: 'structure',
      members: { Message: { target: 'smithy.api#String' } },
      traits: { 'smithy.api#error': 'client' },
    },
    [id('LimitExceeded')]: {
      type: 'structure',
      members: { Message: { target: 'smithy.api#String' } },
      traits: { 'smithy.api#error': 'client' },
    },
  },
};

const ORIGIN = 'https://metrics.eu-west-1.amazonaws.com';

describe('toAwsJsonDocument', () => {
  it('marks the document with what the emulator serves it by, as snapshots store it', async () => {
    const document = JSON.parse(JSON.stringify(toAwsJsonDocument(model)));
    const { fetch, calls } = createEmulatorFetch({ specs: { metrics: document } });

    const response = await fetch(`${ORIGIN}/`, {
      method: 'POST',
      headers: {
        authorization: 'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20240101/eu-west-1/metrics',
        'content-type': 'application/x-amz-json-1.0',
        'x-amz-target': 'Metrics_20240101.GetMetricData',
      },
      body: JSON.stringify({ MetricName: 'CPUUtilization', Period: 60 }),
    });

    expect(isAwsJsonDocument(document)).toBe(true);
    expect(document['x-amz-json']).toEqual({
      version: '1.0',
      targetPrefix: 'Metrics_20240101',
      endpointPrefix: 'metrics',
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ Values: [0], Timestamp: 0 });
    expect(calls.map(({ matched, status }) => ({ matched, status }))).toEqual([
      { matched: { method: 'post', path: '/GetMetricData', source: 'metrics' }, status: 200 },
    ]);
  });
});

describe('toAwsJsonDocument: mixins', () => {
  // The JSON AST doesn't repeat a mixin's members in the shape that uses it.
  const mixed: SmithyModel = {
    smithy: '2.0',
    shapes: {
      [id('Metrics_20240101')]: {
        type: 'service',
        version: '2024-01-01',
        operations: [ref('ListMetrics')],
        traits: {
          'aws.api#service': { sdkId: 'Metrics', endpointPrefix: 'metrics' },
          'aws.auth#sigv4': { name: 'metrics' },
          'aws.protocols#awsJson1_0': {},
        },
      },
      [id('ListMetrics')]: {
        type: 'operation',
        input: ref('ListMetricsInput'),
        output: ref('ListMetricsOutput'),
      },
      [id('PagingMixin')]: {
        type: 'structure',
        members: {
          NextToken: { target: 'smithy.api#String', traits: required },
          Limit: { target: 'smithy.api#Integer' },
        },
        traits: { 'smithy.api#mixin': {} },
      },
      [id('ListMetricsInput')]: {
        type: 'structure',
        mixins: [ref('PagingMixin')],
        // An own member overrides the mixin's, and adds traits to it.
        members: {
          Filter: { target: 'smithy.api#String' },
          Limit: { target: 'smithy.api#Long' },
          NextToken: {
            target: 'smithy.api#String',
            traits: { 'smithy.api#documentation': 'Where the last page ended.' },
          },
        },
      },
      [id('ListMetricsOutput')]: {
        type: 'structure',
        mixins: [ref('PagingMixin')],
        members: {},
      },
    },
  };

  it('includes the members of a shape from its mixins, which its own members override', () => {
    const { schemas } = toAwsJsonDocument(mixed).components as {
      schemas: Record<string, { properties: Record<string, unknown>; required?: string[] }>;
    };

    expect(Object.keys(schemas.ListMetricsRequestContent.properties).sort()).toEqual([
      'Filter',
      'Limit',
      'NextToken',
    ]);
    expect(schemas.ListMetricsRequestContent.properties.Limit).toMatchObject({ type: 'integer' });
    expect(schemas.ListMetricsRequestContent.required).toEqual(['NextToken']);
    expect(schemas.ListMetricsRequestContent.properties.NextToken).toMatchObject({
      description: 'Where the last page ended.',
    });
    expect(Object.keys(schemas.ListMetricsResponseContent.properties).sort()).toEqual([
      'Limit',
      'NextToken',
    ]);
  });
});
