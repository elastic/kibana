/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import YAML from 'yaml';
import { loggerMock } from '@kbn/logging-mocks';
import type { StreamsUnit } from '@kbn/streams-schema';
import type {
  UnitPreviewSampleRequest,
  UnitPreviewSampleResponse,
  UnitPreviewSimulateRequest,
  UnitPreviewSimulateResponse,
} from '../../../common/unit_preview';
import { createPreviewServiceClient } from './preview_service_client';

const unit: StreamsUnit.Configuration = {
  sources: [{ id: 'app', type: 'otlp', supported_telemetry: ['logs'] }],
  processors: [
    {
      id: 'tag-prod',
      type: 'add_fields',
      supported_telemetry: ['logs'],
      config: [
        {
          name: 'fields',
          value: [{ action: 'upsert', location: 'record', name: 'tier', value: 'prod' }],
        },
      ],
    },
  ],
  destinations: [{ id: 'debug-out', type: 'debug', supported_telemetry: ['logs'] }],
  pipelines: [
    {
      id: 'main',
      supported_telemetry: ['logs'],
      config: [
        { name: 'sources', value: ['app'] },
        { name: 'processors', value: ['tag-prod'] },
        { name: 'destinations', value: ['debug-out'] },
      ],
    },
  ],
};

const unitYaml = YAML.stringify(unit);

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
                  body: { stringValue: 'paid' },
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

const sampleRequest: UnitPreviewSampleRequest = {
  unit,
  node: { pipeline: 'main' },
  signal: 'logs',
};
const simulateRequest: UnitPreviewSimulateRequest = { ...sampleRequest, records };

const sampleResponse: UnitPreviewSampleResponse = {
  records,
  scanned: 2340,
  elsewhere: [
    { pipeline: 'main', route: 1, count: 1800 },
    { pipeline: 'main', discarded: true, count: 400 },
  ],
  problems: [{ pipeline: 'main', route: 0, effect: 'misrouted', message: 'not JSON', count: 12 }],
  cursor: 'opaque',
  reason: 'limit',
};

const simulateResponse: UnitPreviewSimulateResponse = {
  problems: [],
  steps: [{ index: 0, processor: 'tag-prod', fields: ['log.attributes["tier"]'] }],
  detected_fields: ['log.attributes["tier"]'],
  records: [{ id: '0-18342-3', steps: [{ result: 'changed' }], output: [records[0].otlp] }],
  truncated: false,
};

const answer = (status: number, text: string) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => text,
});

const createClient = (fetchImpl: jest.Mock, url = 'https://preview.example:8443') =>
  createPreviewServiceClient({ config: { url, ssl: {} }, logger: loggerMock.create(), fetchImpl });

const sentBody = (fetchImpl: jest.Mock, call = 0) => JSON.parse(fetchImpl.mock.calls[call][1].body);

describe('createPreviewServiceClient', () => {
  it('answers 503 naming the setting, without a call, when the URL is not configured', async () => {
    const fetchImpl = jest.fn();
    const logger = loggerMock.create();
    const { sample, simulate } = createPreviewServiceClient({
      config: { ssl: {} },
      logger,
      fetchImpl,
    });

    await expect(sample({ unitId: 'default', request: sampleRequest })).rejects.toMatchObject({
      statusCode: 503,
      message: expect.stringContaining('xpack.streams.preview.url'),
    });
    await expect(simulate({ unitId: 'default', request: simulateRequest })).rejects.toMatchObject({
      statusCode: 503,
      message: expect.stringContaining('xpack.streams.preview.url'),
    });

    expect(fetchImpl).not.toHaveBeenCalled();
    // An unset URL is the normal state until the setting is rolled out, so the client stays quiet.
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  describe('sample', () => {
    it('POSTs the draft as unit_yaml with the node and signal, and returns the result as it is', async () => {
      const fetchImpl = jest.fn().mockResolvedValue(answer(200, JSON.stringify(sampleResponse)));
      const { sample } = createClient(fetchImpl, 'https://preview.example:8443/');

      await expect(sample({ unitId: 'default', request: sampleRequest })).resolves.toEqual(
        sampleResponse
      );

      expect(fetchImpl).toHaveBeenCalledWith(
        'https://preview.example:8443/v1/units/default/preview/sample',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          // No limit or cursor: the service applies its own defaults.
          body: JSON.stringify({ unit_yaml: unitYaml, node: { pipeline: 'main' }, signal: 'logs' }),
          signal: expect.any(AbortSignal),
        }
      );
    });

    it('forwards the route, limit and cursor when they are given', async () => {
      const fetchImpl = jest.fn().mockResolvedValue(answer(200, JSON.stringify(sampleResponse)));

      await createClient(fetchImpl).sample({
        unitId: 'default',
        request: {
          ...sampleRequest,
          node: { pipeline: 'main', route: 0 },
          signal: 'docs',
          limit: 500,
          cursor: 'opaque',
        },
      });

      expect(sentBody(fetchImpl)).toEqual({
        unit_yaml: unitYaml,
        node: { pipeline: 'main', route: 0 },
        signal: 'docs',
        limit: 500,
        cursor: 'opaque',
      });
    });

    it('returns a response without records as it is', async () => {
      const notProvisioned = {
        records: [],
        scanned: 0,
        elsewhere: [],
        problems: [],
        reason: 'not_provisioned',
      };
      const fetchImpl = jest.fn().mockResolvedValue(answer(200, JSON.stringify(notProvisioned)));

      await expect(
        createClient(fetchImpl).sample({ unitId: 'default', request: sampleRequest })
      ).resolves.toEqual(notProvisioned);
    });
  });

  describe('simulate', () => {
    it('POSTs the draft and the records unchanged, and returns the result as it is', async () => {
      const fetchImpl = jest.fn().mockResolvedValue(answer(200, JSON.stringify(simulateResponse)));

      await expect(
        createClient(fetchImpl).simulate({ unitId: 'default', request: simulateRequest })
      ).resolves.toEqual(simulateResponse);

      expect(fetchImpl).toHaveBeenCalledWith(
        'https://preview.example:8443/v1/units/default/preview/simulate',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            unit_yaml: unitYaml,
            node: { pipeline: 'main' },
            signal: 'logs',
            records,
          }),
          signal: expect.any(AbortSignal),
        }
      );
    });

    it('forwards output_at when it is given', async () => {
      const fetchImpl = jest.fn().mockResolvedValue(answer(200, JSON.stringify(simulateResponse)));

      await createClient(fetchImpl).simulate({
        unitId: 'default',
        request: { ...simulateRequest, output_at: { step: 0 } },
      });

      expect(sentBody(fetchImpl).output_at).toEqual({ step: 0 });
    });
  });

  it('sends only the fields of the contract, so never credentials', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(answer(200, '{}'));
    const { sample, simulate } = createClient(fetchImpl);
    const credentials = [{ name: 'es-prod', ciphertext: 'v1.k.i.c' }];

    await sample({
      unitId: 'default',
      request: { ...sampleRequest, credentials } as UnitPreviewSampleRequest,
    });
    await simulate({
      unitId: 'default',
      request: { ...simulateRequest, credentials } as UnitPreviewSimulateRequest,
    });

    expect(Object.keys(sentBody(fetchImpl, 0))).toEqual(['unit_yaml', 'node', 'signal']);
    expect(Object.keys(sentBody(fetchImpl, 1))).toEqual(['unit_yaml', 'node', 'signal', 'records']);
  });

  describe.each([
    ['sample', 'Failed to sample records for the pipeline preview'],
    ['simulate', 'Failed to simulate the pipeline preview'],
  ] as const)('%s errors', (operation, prefix) => {
    const callWith = (fetchImpl: jest.Mock, abortSignal?: AbortSignal) => {
      const client = createClient(fetchImpl);
      return operation === 'sample'
        ? client.sample({ unitId: 'default', request: sampleRequest, abortSignal })
        : client.simulate({ unitId: 'default', request: simulateRequest, abortSignal });
    };
    const callAnswered = (status: number, text: string) =>
      callWith(jest.fn().mockResolvedValue(answer(status, text)));

    it('keeps the 400 of a draft that does not compile, with its diagnostics', async () => {
      const diagnostics = [
        {
          severity: 'error',
          code: 'invalid_ottl',
          message: 'OTTL parse error',
          path: '/processors/0/config/0',
          line: 12,
        },
        { severity: 'warning', code: 'unused_field', message: 'field is unused' },
      ];

      await expect(
        callAnswered(400, JSON.stringify({ valid: false, diagnostics }))
      ).rejects.toMatchObject({
        statusCode: 400,
        // The diagnostics quote the draft, so they stay out of the message that analytics gets.
        message: `${prefix}: the draft does not compile.`,
        data: { valid: false, diagnostics },
      });
    });

    it('keeps a 400 without diagnostics, with the text of the service as data', async () => {
      await expect(callAnswered(400, 'node.pipeline is required\n')).rejects.toMatchObject({
        statusCode: 400,
        message: `${prefix}: the service answered 400.`,
        data: { detail: 'node.pipeline is required' },
      });
    });

    it('keeps what the service said out of the message and the stack, which analytics gets', async () => {
      const error = await callAnswered(500, 'record body: card=4111111111111111').catch(
        (caught: Error) => caught
      );

      expect(error).toMatchObject({
        message: `${prefix}: the service answered 500.`,
        data: { detail: 'record body: card=4111111111111111' },
      });
      expect((error as Error).stack).not.toContain('4111111111111111');
    });

    it('has no data when the service said nothing', async () => {
      await expect(callAnswered(500, ' \n')).rejects.toMatchObject({
        statusCode: 502,
        data: undefined,
      });
    });

    it('keeps a 429', async () => {
      await expect(callAnswered(429, 'too many preview requests')).rejects.toMatchObject({
        statusCode: 429,
        message: `${prefix}: the service answered 429.`,
        data: { detail: 'too many preview requests' },
      });
    });

    it('reads a 501 as the preview not being available yet', async () => {
      await expect(callAnswered(501, 'not implemented\n')).rejects.toMatchObject({
        statusCode: 501,
        message: 'The pipeline preview is not available yet.',
      });
    });

    it.each([401, 403])(
      'answers 502 when the service rejects the client certificate with %s',
      async (status) => {
        await expect(
          callAnswered(status, 'verified client certificate required')
        ).rejects.toMatchObject({
          statusCode: 502,
          message: `${prefix}: the service answered ${status}.`,
          data: { detail: 'verified client certificate required' },
        });
      }
    );

    it.each([500, 502, 503, 504])('answers 502 for a %s of the service', async (status) => {
      await expect(callAnswered(status, 'boom')).rejects.toMatchObject({
        statusCode: 502,
        message: `${prefix}: the service answered ${status}.`,
        data: { detail: 'boom' },
      });
    });

    it.each([404, 413])('keeps a %s', async (status) => {
      await expect(callAnswered(status, 'nope')).rejects.toMatchObject({ statusCode: status });
    });

    // The route layer has no case for these, so kept as they are they would be answered as 500.
    it.each([405, 408, 409, 415, 422])('answers 502 for a %s of the service', async (status) => {
      await expect(callAnswered(status, 'nope')).rejects.toMatchObject({
        statusCode: 502,
        message: `${prefix}: the service answered ${status}.`,
        data: { detail: 'nope' },
      });
    });

    it.each(['', 'not json', '[]', 'null', '"ok"'])(
      'answers 502 for a 200 whose body is %p',
      async (text) => {
        await expect(callAnswered(200, text)).rejects.toMatchObject({
          statusCode: 502,
          message: `${prefix}: the service returned a result Kibana cannot read.`,
        });
      }
    );

    it('answers 502 when the service cannot be reached', async () => {
      const fetchImpl = jest.fn().mockRejectedValue(new Error('connect ECONNREFUSED'));

      await expect(callWith(fetchImpl)).rejects.toMatchObject({
        statusCode: 502,
        message:
          'Failed to reach streams-pipeline-preview at https://preview.example:8443: connect ECONNREFUSED.',
      });
    });

    it('aborts the call to the service when the caller aborts', async () => {
      const callerController = new AbortController();
      const fetchImpl = jest.fn(
        (_url: string, { signal }: { signal: AbortSignal }) =>
          new Promise<never>((_, reject) => {
            signal.addEventListener('abort', () => reject(new Error('This operation was aborted')));
            callerController.abort();
          })
      );

      await expect(callWith(fetchImpl, callerController.signal)).rejects.toMatchObject({
        statusCode: 499,
        message: 'The request to streams-pipeline-preview was cancelled by its caller.',
      });
    });

    it('names the timeout when the service does not answer in time', async () => {
      jest.useFakeTimers();
      try {
        const fetchImpl = jest.fn(
          (_url: string, { signal }: { signal: AbortSignal }) =>
            new Promise<never>((_, reject) => {
              signal.addEventListener('abort', () =>
                reject(new Error('This operation was aborted'))
              );
            })
        );

        const rejection = expect(
          callWith(fetchImpl, new AbortController().signal)
        ).rejects.toMatchObject({
          statusCode: 502,
          message:
            'Failed to reach streams-pipeline-preview at https://preview.example:8443: no response within 30 seconds.',
        });
        await jest.advanceTimersByTimeAsync(30_000);
        await rejection;
      } finally {
        jest.useRealTimers();
      }
    });
  });
});
