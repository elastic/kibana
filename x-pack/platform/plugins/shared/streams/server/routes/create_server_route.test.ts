/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors, type DiagnosticResult } from '@elastic/elasticsearch';
import { StatusError } from '../lib/streams/errors/status_error';
import { createServerRoute } from './create_server_route';

describe('createServerRoute', () => {
  it('keeps a 413 from the config distributor instead of surfacing it as 500', async () => {
    const route = createServerRoute({
      endpoint: 'PUT /internal/streams/test',
      security: { authz: { enabled: false, reason: 'test route' } },
      handler: async () => {
        throw new StatusError(
          'Failed to publish Streams unit [default] to config distributor',
          413
        );
      },
    });
    const telemetry = {
      startTrackingEndpointLatency: () => () => {},
      reportStreamsStateError: jest.fn(),
    };

    await expect(
      route['PUT /internal/streams/test'].handler({ telemetry } as unknown as Parameters<
        (typeof route)['PUT /internal/streams/test']['handler']
      >[0])
    ).rejects.toMatchObject({ isBoom: true, output: { statusCode: 413 } });
    expect(telemetry.reportStreamsStateError).toHaveBeenCalledTimes(1);
  });

  it('does not report a call its caller cancelled as a state error', async () => {
    const cancelled = new StatusError(
      'The request to streams-pipeline-preview was cancelled by its caller.',
      499
    );
    const route = createServerRoute({
      endpoint: 'POST /internal/streams/test',
      security: { authz: { enabled: false, reason: 'test route' } },
      handler: async () => {
        throw cancelled;
      },
    });
    const telemetry = {
      startTrackingEndpointLatency: () => () => {},
      reportStreamsStateError: jest.fn(),
    };

    await expect(
      route['POST /internal/streams/test'].handler({ telemetry } as unknown as Parameters<
        (typeof route)['POST /internal/streams/test']['handler']
      >[0])
    ).rejects.toBe(cancelled);
    expect(telemetry.reportStreamsStateError).not.toHaveBeenCalled();
  });

  it.each([
    [429, 'Failed to simulate the pipeline preview: 429 too many preview requests'],
    [501, 'The pipeline preview is not available yet.'],
  ])('keeps a %s from the preview service with its message', async (statusCode, message) => {
    const route = createServerRoute({
      endpoint: 'POST /internal/streams/test',
      security: { authz: { enabled: false, reason: 'test route' } },
      handler: async () => {
        throw new StatusError(message, statusCode);
      },
    });
    const telemetry = {
      startTrackingEndpointLatency: () => () => {},
      reportStreamsStateError: jest.fn(),
    };

    await expect(
      route['POST /internal/streams/test'].handler({ telemetry } as unknown as Parameters<
        (typeof route)['POST /internal/streams/test']['handler']
      >[0])
    ).rejects.toMatchObject({
      isBoom: true,
      message,
      output: { statusCode, payload: { message } },
    });
  });

  it.each([429, 501])(
    'leaves an Elasticsearch %s as it was, to be answered as 500',
    async (statusCode) => {
      const elasticsearchError = new errors.ResponseError({
        statusCode,
        body: { error: { type: 'es_rejected_execution_exception', reason: 'queue full' } },
        headers: {},
        warnings: [],
        meta: {} as DiagnosticResult['meta'],
      });
      const route = createServerRoute({
        endpoint: 'POST /internal/streams/test',
        security: { authz: { enabled: false, reason: 'test route' } },
        handler: async () => {
          throw elasticsearchError;
        },
      });
      const telemetry = {
        startTrackingEndpointLatency: () => () => {},
        reportStreamsStateError: jest.fn(),
      };

      const rejection = route['POST /internal/streams/test']
        .handler({ telemetry } as unknown as Parameters<
          (typeof route)['POST /internal/streams/test']['handler']
        >[0])
        .catch((error) => error);

      // Not a Boom error, so the route repository answers it as 500 and logs it at error level.
      await expect(rejection).resolves.toBe(elasticsearchError);
      expect(elasticsearchError).not.toHaveProperty('isBoom');
    }
  );
});
