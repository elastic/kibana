/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Subject } from 'rxjs';
import YAML from 'yaml';
import { loggerMock } from '@kbn/logging-mocks';
import { makeZodValidationObject } from '@kbn/server-route-repository/src/make_zod_validation_object';
import type { PreviewServiceClient } from '../../../lib/unit_preview/preview_service_client';
import { createPreviewServiceClient } from '../../../lib/unit_preview/preview_service_client';
import { sampleUnitPreviewRoute, simulateUnitPreviewRoute } from './preview_route';
import { putStreamsUnitRoute } from './route';

const MIB = 1024 * 1024;
const PREVIEW_URL = 'https://preview.example';

const unit = {
  sources: [{ id: 'app', type: 'otlp', supported_telemetry: ['logs'] }],
  destinations: [{ id: 'debug-out', type: 'debug', supported_telemetry: ['logs'] }],
  pipelines: [
    {
      id: 'main',
      supported_telemetry: ['logs'],
      config: [
        { name: 'sources', value: ['app'] },
        { name: 'destinations', value: ['debug-out'] },
      ],
    },
  ],
};

const records = [
  {
    id: '0-18342-3',
    otlp: {
      resourceLogs: [
        {
          resource: { attributes: [{ key: 'service.name', value: { stringValue: 'checkout' } }] },
          scopeLogs: [
            {
              scope: {},
              logRecords: [
                {
                  timeUnixNano: '1544712660300000000',
                  body: { kvlistValue: { values: [{ key: 'order.status', value: null }] } },
                  attributes: [{ key: 'http.status', value: { intValue: '200' } }],
                },
              ],
            },
          ],
        },
      ],
    },
  },
];

const sampleBody = { unit, node: { pipeline: 'main', route: 0 }, signal: 'logs', limit: 100 };
const simulateBody = { unit, node: { pipeline: 'main' }, signal: 'logs', records };

const operations = {
  sample: {
    route: sampleUnitPreviewRoute['POST /internal/streams/unit/{id}/_sample'],
    body: sampleBody,
    maxBytes: 4 * MIB,
    result: { records, scanned: 2340, elsewhere: [], problems: [], reason: 'limit' },
  },
  simulate: {
    route: simulateUnitPreviewRoute['POST /internal/streams/unit/{id}/_simulate'],
    body: simulateBody,
    maxBytes: 8 * MIB,
    result: { problems: [], steps: [], detected_fields: [], records: [], truncated: false },
  },
} as const;

type Operation = keyof typeof operations;

const callHandler = (
  operation: Operation,
  {
    unitPreview,
    canvasEnabled = true,
    aborted$ = new Subject<void>(),
  }: { unitPreview: PreviewServiceClient; canvasEnabled?: boolean; aborted$?: Subject<void> }
) =>
  operations[operation].route.handler({
    params: { path: { id: 'default' }, body: operations[operation].body },
    request: { events: { aborted$ } },
    logger: loggerMock.create(),
    telemetry: {
      startTrackingEndpointLatency: jest.fn().mockReturnValue(jest.fn()),
      reportStreamsStateError: jest.fn(),
    },
    // Only the UI setting is read: the draft may be unsaved, so no saved object is loaded.
    getScopedClients: jest.fn().mockResolvedValue({
      uiSettingsClient: { get: jest.fn().mockResolvedValue(canvasEnabled) },
    }),
    unitPreview,
  } as never);

const mockClient = (): jest.Mocked<PreviewServiceClient> => ({
  isConfigured: true,
  sample: jest.fn(),
  simulate: jest.fn(),
});

const answer = (status: number, text: string) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => text,
});

/** The real client in front of a mocked preview service. */
const clientOf = (fetchImpl: jest.Mock, { url }: { url?: string } = { url: PREVIEW_URL }) =>
  createPreviewServiceClient({ config: { url, ssl: {} }, logger: loggerMock.create(), fetchImpl });

/** The validation the platform runs on a request before the handler sees it. */
const validationOf = (operation: Operation) => {
  const { params } = operations[operation].route;
  if (!params) {
    throw new Error(`The ${operation} route has no params schema`);
  }
  return makeZodValidationObject(params);
};

describe.each(['sample', 'simulate'] as const)('POST /internal/streams/unit/{id}/_%s', (name) => {
  const { route, body, maxBytes, result } = operations[name];

  it('is internal, needs the privilege of saving a unit and raises the body limit', () => {
    const options = 'options' in route ? route.options : undefined;

    expect(options).toMatchObject({ access: 'internal', body: { maxBytes } });
    expect(route.security).toEqual({ authz: { requiredPrivileges: ['manage_streams_v2'] } });
    expect(route.security).toEqual(putStreamsUnitRoute['PUT /internal/streams/unit/{id}'].security);
  });

  it('passes the unit id, the body and an abort signal to the client and returns its answer', async () => {
    const unitPreview = mockClient();
    unitPreview[name].mockResolvedValue(result as never);

    await expect(callHandler(name, { unitPreview })).resolves.toBe(result);

    expect(unitPreview[name]).toHaveBeenCalledWith({
      unitId: 'default',
      request: body,
      abortSignal: expect.any(AbortSignal),
    });
  });

  it('aborts the call to the preview service when the browser request is aborted', async () => {
    const unitPreview = mockClient();
    unitPreview[name].mockResolvedValue(result as never);
    const aborted$ = new Subject<void>();

    await callHandler(name, { unitPreview, aborted$ });
    const [{ abortSignal }] = unitPreview[name].mock.calls[0];

    expect(abortSignal?.aborted).toBe(false);
    aborted$.next();
    expect(abortSignal?.aborted).toBe(true);
  });

  it('answers 404 without a call when the canvas is disabled', async () => {
    const unitPreview = mockClient();

    await expect(callHandler(name, { unitPreview, canvasEnabled: false })).rejects.toMatchObject({
      output: { statusCode: 404 },
    });
    expect(unitPreview[name]).not.toHaveBeenCalled();
  });

  it('forwards the draft as unit_yaml, without credentials, and returns the result', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(answer(200, JSON.stringify(result)));

    await expect(callHandler(name, { unitPreview: clientOf(fetchImpl) })).resolves.toEqual(result);

    const [url, init] = fetchImpl.mock.calls[0];
    const { unit: draft, ...rest } = body;
    expect(url).toBe(`${PREVIEW_URL}/v1/units/default/preview/${name}`);
    expect(JSON.parse(init.body)).toEqual({ unit_yaml: YAML.stringify(draft), ...rest });
  });

  it('answers 503 naming the setting, without a call, when the preview URL is not set', async () => {
    const fetchImpl = jest.fn();

    await expect(callHandler(name, { unitPreview: clientOf(fetchImpl, {}) })).rejects.toMatchObject(
      {
        isBoom: true,
        output: { statusCode: 503 },
        message: 'The pipeline preview is not configured: xpack.streams.preview.url is not set.',
      }
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('answers the 400 of a draft that does not compile with its diagnostics as data', async () => {
    const diagnostics = [
      {
        severity: 'error',
        code: 'invalid_ottl',
        message: 'OTTL parse error',
        path: '/processors/0/config/0',
      },
    ];
    const fetchImpl = jest
      .fn()
      .mockResolvedValue(answer(400, JSON.stringify({ valid: false, diagnostics })));

    await expect(callHandler(name, { unitPreview: clientOf(fetchImpl) })).rejects.toMatchObject({
      isBoom: true,
      output: { statusCode: 400 },
      message: expect.stringContaining('the draft does not compile'),
      // The route answers `data` as `attributes.data`, where the UI reads a rejected unit save.
      data: { valid: false, diagnostics },
    });
  });

  it.each([
    ['a 429 as 429', 429, 'too many preview requests', 429],
    ['a 501 as 501', 501, 'not implemented', 501],
    ['a rejected certificate (401) as 502', 401, 'verified client certificate required', 502],
    ['a rejected certificate (403) as 502', 403, 'client certificate has no target', 502],
    ['a 404 as 404', 404, 'no such unit', 404],
    ['a 413 as 413', 413, 'too large', 413],
    ['a 405 as 502', 405, 'method not allowed', 502],
    ['a 422 as 502', 422, 'unprocessable', 502],
    ['a 500 as 502', 500, 'boom', 502],
    ['a 503 of the service as 502', 503, 'not ready', 502],
  ])('answers %s', async (_, serviceStatus, text, statusCode) => {
    const fetchImpl = jest.fn().mockResolvedValue(answer(serviceStatus, text));

    await expect(callHandler(name, { unitPreview: clientOf(fetchImpl) })).rejects.toMatchObject({
      isBoom: true,
      output: { statusCode },
    });
  });

  it('reads a 501 as the preview not being available yet', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(answer(501, 'not implemented\n'));

    await expect(callHandler(name, { unitPreview: clientOf(fetchImpl) })).rejects.toMatchObject({
      output: { statusCode: 501 },
      message: 'The pipeline preview is not available yet.',
    });
  });

  it('answers 502 when the preview service cannot be reached', async () => {
    const fetchImpl = jest.fn().mockRejectedValue(new Error('connect ECONNREFUSED'));

    await expect(callHandler(name, { unitPreview: clientOf(fetchImpl) })).rejects.toMatchObject({
      isBoom: true,
      output: { statusCode: 502 },
    });
  });

  it('validates the body as the platform does and hands it over unchanged', () => {
    const validation = validationOf(name);

    expect(validation.params.parse({ id: 'default' })).toEqual({ id: 'default' });
    expect(validation.body.parse(body)).toEqual(body);
    expect(validation.params.safeParse({ id: 'Not An Id' }).success).toBe(false);
    expect(validation.body.safeParse(undefined).success).toBe(false);
    expect(validation.body.safeParse({ ...body, signal: 'profiles' }).success).toBe(false);
    expect(validation.body.safeParse({ ...body, unit_yaml: 'sources: []' }).success).toBe(false);
    expect(validation.body.safeParse({ ...body, credentials: [] }).success).toBe(false);
  });
});

describe('preview request limits', () => {
  const sampleValidation = validationOf('sample');
  const simulateValidation = validationOf('simulate');

  it('accepts a sample limit of up to 500', () => {
    expect(sampleValidation.body.safeParse({ ...sampleBody, limit: 500 }).success).toBe(true);
    expect(sampleValidation.body.safeParse({ ...sampleBody, limit: 501 }).success).toBe(false);
    expect(sampleValidation.body.safeParse({ ...sampleBody, limit: 0 }).success).toBe(false);
  });

  it('accepts up to 1,000 records to simulate', () => {
    const withRecords = (count: number) => ({
      ...simulateBody,
      records: Array.from({ length: count }, (_, index) => ({ ...records[0], id: `0-1-${index}` })),
    });

    expect(simulateValidation.body.safeParse(withRecords(1000)).success).toBe(true);
    expect(simulateValidation.body.safeParse(withRecords(1001)).success).toBe(false);
  });

  it('rejects a draft nested deep enough to overflow the stack, without throwing', () => {
    const deep = JSON.parse(`${'{"a":'.repeat(100000)}1${'}'.repeat(100000)}`);

    for (const result of [
      sampleValidation.body.safeParse({ ...sampleBody, unit: deep }),
      simulateValidation.body.safeParse({ ...simulateBody, unit: deep }),
    ]) {
      expect(result.success).toBe(false);
      expect(result.error?.issues[0].message).toBe('unit must not nest deeper than 128 levels');
    }
  });

  it('accepts a record up to its own, higher depth limit and rejects a deeper one without throwing', () => {
    const recordOf = (depth: number) => ({
      id: '0-1-0',
      otlp: JSON.parse(`${'{"a":'.repeat(depth)}1${'}'.repeat(depth)}`),
    });
    const withRecord = (depth: number) =>
      simulateValidation.body.safeParse({ ...simulateBody, records: [recordOf(depth)] });

    // The record itself is the first level.
    expect(withRecord(511).success).toBe(true);

    for (const depth of [512, 100000]) {
      const result = withRecord(depth);

      expect(result.success).toBe(false);
      expect(result.error?.issues[0].message).toBe('a record must not nest deeper than 512 levels');
    }
  });
});
