/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { createEmulatorFetch } from '../../fetch/create_emulator_fetch';
import type { OpenApiDocument } from '../../schema/types';

// Conversions of the Smithy models next to them, described in __fixtures__/aws_json/README.md.
const loadDocument = (name: string): OpenApiDocument =>
  JSON.parse(
    readFileSync(join(__dirname, '__fixtures__', 'aws_json', `${name}.openapi.json`), 'utf8')
  );

// Shaped like CloudWatch: awsJson1_0 with SigV4, errors and a blob output.
const metrics = loadDocument('metrics');

const ORIGIN = 'https://metrics.eu-west-1.amazonaws.com';
const SIGNED = {
  authorization: 'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20240101/eu-west-1/metrics',
};

describe('AWS JSON services', () => {
  const send = (
    fetch: typeof globalThis.fetch,
    target: string,
    body: unknown,
    headers: Record<string, string> = {}
  ) =>
    fetch(`${ORIGIN}/`, {
      method: 'POST',
      headers: {
        ...SIGNED,
        'content-type': 'application/x-amz-json-1.0',
        'x-amz-target': target,
        ...headers,
      },
      body: JSON.stringify(body),
    });

  it('says it answers the hosts of its services, whose requests all go to the root path', () => {
    const { answers } = createEmulatorFetch({ specs: { metrics } });

    expect(answers('POST', new URL(`${ORIGIN}/`))).toBe(true);
    expect(answers('POST', new URL('https://other.example/'))).toBe(false);
  });

  it('routes requests by X-Amz-Target and answers with the output shape', async () => {
    const { fetch, calls } = createEmulatorFetch({ specs: { metrics } });

    const response = await send(fetch, 'Metrics_20240101.GetMetricData', {
      MetricName: 'CPUUtilization',
      Period: 60,
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/x-amz-json-1.0');
    expect(await response.json()).toEqual({ Values: [0], Timestamp: 0 });
    expect(calls).toEqual([
      {
        request: `POST ${ORIGIN}/`,
        operation: 'GetMetricData',
        matched: { method: 'post', path: '/GetMetricData', source: 'metrics' },
        responseSource: 'generated',
        status: 200,
        requestViolations: [],
        responseViolations: [],
      },
    ]);
  });

  it("accepts CloudWatch's legacy application/json with Content-Encoding: amz-1.0", async () => {
    const { fetch } = createEmulatorFetch({ specs: [metrics] });

    const response = await send(
      fetch,
      'Metrics_20240101.GetMetricData',
      { MetricName: 'CPUUtilization' },
      { 'content-type': 'application/json', 'content-encoding': 'amz-1.0' }
    );

    expect(response.status).toBe(200);
  });

  it('validates the input shape by member name, with NaN and Infinity for doubles', async () => {
    const { fetch, calls } = createEmulatorFetch({ specs: [metrics] });

    const valid = await send(fetch, 'Metrics_20240101.GetMetricData', {
      MetricName: 'm',
      Threshold: 'NaN',
    });
    // awsJson ignores @jsonName, so `period` is not the `Period` member.
    const invalid = await send(fetch, 'Metrics_20240101.GetMetricData', { Period: 0, period: 60 });

    expect(valid.status).toBe(200);
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({
      __type: 'ValidationException',
      message: expect.stringContaining('MetricName'),
    });
    expect(calls[1].requestViolations.map(({ path }) => path.join('.'))).toEqual([
      'body',
      'body.Period',
    ]);
  });

  it('takes an empty body only for inputs without required members', async () => {
    const { fetch } = createEmulatorFetch({ specs: [metrics] });

    // `GetMetricData` requires `MetricName`, so omitting the whole input is as invalid as `{}`.
    const withRequired = await send(fetch, 'Metrics_20240101.GetMetricData', undefined);
    const noInput = await send(fetch, 'Metrics_20240101.GetWidget', undefined);

    expect(withRequired.status).toBe(400);
    expect(await withRequired.json()).toEqual({
      __type: 'ValidationException',
      message: expect.any(String),
    });
    expect(noInput.status).toBe(200);
  });

  it('answers as AWS does when a request reaches no operation or lacks credentials', async () => {
    const { fetch, calls } = createEmulatorFetch({ specs: [metrics] });

    const unknown = await send(fetch, 'Metrics_20240101.DeleteEverything', {});
    const otherService = await send(fetch, 'Logs_20140328.GetMetricData', {});
    const xml = await send(
      fetch,
      'Metrics_20240101.GetMetricData',
      {},
      { 'content-type': 'text/xml' }
    );
    const unsigned = await send(fetch, 'Metrics_20240101.GetWidget', {}, { authorization: '' });
    const elsewhere = await fetch(`${ORIGIN}/GetWidget`, { method: 'POST', headers: SIGNED });

    expect(
      await Promise.all(
        [unknown, otherService, xml, unsigned, elsewhere].map(async (response) => [
          response.status,
          (await response.json()).__type,
        ])
      )
    ).toEqual([
      [400, 'UnknownOperationException'],
      [400, 'UnknownOperationException'],
      [400, 'SerializationException'],
      [403, 'MissingAuthenticationTokenException'],
      [404, 'UnknownOperationException'],
    ]);
    expect(calls.map(({ operation }) => operation)).toEqual([
      undefined,
      undefined,
      undefined,
      'GetWidget',
      undefined,
    ]);
  });

  it('serves fixtures, including modeled errors, and samples blobs as base64', async () => {
    const { fetch, calls, rejectedResponses } = createEmulatorFetch({
      specs: [metrics],
      fixtures: [
        {
          operation: { method: 'post', path: '/GetMetricData' },
          response: {
            status: 400,
            headers: { 'content-type': 'application/x-amz-json-1.0' },
            body: { __type: 'example.metrics#LimitExceeded', Message: 'Slow down' },
          },
        },
      ],
    });

    const limited = await send(fetch, 'Metrics_20240101.GetMetricData', { MetricName: 'm' });
    const widget = await send(fetch, 'Metrics_20240101.GetWidget', {});

    expect(limited.status).toBe(400);
    expect(await limited.json()).toEqual({
      __type: 'example.metrics#LimitExceeded',
      Message: 'Slow down',
    });
    expect(rejectedResponses).toEqual([]);
    expect(await widget.json()).toEqual({ Image: expect.any(String) });
    expect(calls.flatMap(({ responseViolations }) => responseViolations)).toEqual([]);
  });

  it('serves operations with an @endpoint host prefix from a subdomain', async () => {
    const { fetch } = createEmulatorFetch({ specs: [metrics] });

    const response = await fetch('https://data.metrics.eu-west-1.amazonaws.com/', {
      method: 'POST',
      headers: {
        ...SIGNED,
        'content-type': 'application/x-amz-json-1.0',
        'x-amz-target': 'Metrics_20240101.GetWidget',
      },
    });

    expect(response.status).toBe(200);
  });
});

describe('AWS JSON services: mixins', () => {
  const mixins = loadDocument('mixins');

  it('validates requests against the inherited required members', async () => {
    const { fetch } = createEmulatorFetch({ specs: [mixins] });
    const send = (body: unknown) =>
      fetch('https://metrics.eu-west-1.amazonaws.com/', {
        method: 'POST',
        headers: {
          authorization: 'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20240101/eu-west-1/metrics',
          'content-type': 'application/x-amz-json-1.0',
          'x-amz-target': 'Metrics_20240101.ListMetrics',
        },
        body: JSON.stringify(body),
      });

    expect((await send({ Filter: 'cpu' })).status).toBe(400);
    expect((await send({ NextToken: 't' })).status).toBe(200);
  });
});

describe('AWS JSON services: nulls', () => {
  const nulls = loadDocument('nulls');

  const send = async (body: unknown) => {
    const { fetch, calls } = createEmulatorFetch({ specs: [nulls] });
    const response = await fetch('https://metrics.eu-west-1.amazonaws.com/', {
      method: 'POST',
      headers: {
        authorization: 'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20240101/eu-west-1/metrics',
        'content-type': 'application/x-amz-json-1.0',
        'x-amz-target': 'Metrics_20240101.PutTags',
      },
      body: JSON.stringify(body),
    });
    return { response, calls };
  };

  it('keeps the nulls of sparse maps, which count towards their length', async () => {
    const { response } = await send({ Name: 'n', Tags: { owner: null } });

    expect(response.status).toBe(200);
  });

  it('drops null structure members as absent, so a null required member is missing', async () => {
    const optional = await send({ Name: 'n', Detail: { Note: null }, Tags: { a: 'b' } });
    const missing = await send({ Name: null });

    expect(optional.response.status).toBe(200);
    expect(missing.response.status).toBe(400);
  });
});
