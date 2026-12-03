/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook, waitFor } from '@testing-library/react';
import { STREAMS_DEFAULT_UNIT_ID } from '@kbn/streams-plugin/common';
import type { StreamsUnit } from '@kbn/streams-schema';
import { createUnitRepository, type Unit } from '../../../../services/unit_repository';
import { localElasticsearchCredentialName } from '../../../streams_layout/destinations/destination_models';
import {
  UNIT_CHECK_KEY_PLACEHOLDER,
  type UnitSaveRequest,
} from './state_management/unit_save_request';
import { useUnitReviewCheck } from './use_unit_review_check';

const unit: Unit = {
  unit: {
    sources: [{ id: 'src', type: 'otlp', supported_telemetry: ['logs'] }],
    destinations: [{ id: 'local-es', type: 'elasticsearch', supported_telemetry: ['logs'] }],
    pipelines: [],
  },
  ui_metadata: {},
};

const request: UnitSaveRequest = {
  unit,
  secrets: {},
  destinationKeysToCreate: [{ id: 'local-es', patterns: ['logs-*'] }],
};

const httpError = (statusCode: number, message: string) =>
  Object.assign(new Error(message), {
    name: 'HttpFetchError',
    request: {},
    body: { statusCode, error: 'Error', message },
  });

const routeError = { severity: 'error', code: 'E050', message: 'bad condition' } as const;

const renderCheck = (
  validate: jest.Mock,
  {
    enabled = true,
    onDiagnostics = jest.fn(),
  }: { enabled?: boolean; onDiagnostics?: jest.Mock } = {}
) => {
  const hook = renderHook(
    (props: { enabled: boolean }) =>
      useUnitReviewCheck({ enabled: props.enabled, request, validate, onDiagnostics }),
    { initialProps: { enabled } }
  );
  return { ...hook, onDiagnostics };
};

const verdict = (value: StreamsUnit.ValidateResponse) => jest.fn().mockResolvedValue(value);

describe('useUnitReviewCheck', () => {
  it('does not run while the review does not ask for it', () => {
    const validate = verdict({ valid: true, diagnostics: [] });
    const { result } = renderCheck(validate, { enabled: false });
    expect(validate).not.toHaveBeenCalled();
    expect(result.current).toEqual({ status: 'idle' });
  });

  it('runs once with a placeholder for the key to create, and nothing else', async () => {
    const fetch = jest.fn().mockResolvedValue({ valid: true, diagnostics: [] });
    const { validate } = createUnitRepository({
      streamsRepositoryClient: { fetch } as never,
      unitId: STREAMS_DEFAULT_UNIT_ID,
    });
    const { result } = renderCheck(jest.fn(validate));

    expect(result.current).toEqual({ status: 'running' });
    await waitFor(() => expect(result.current).toEqual({ status: 'valid', warnings: [] }));
    expect(fetch).toHaveBeenCalledTimes(1);
    const [[endpoint, { params }]] = fetch.mock.calls;
    expect(endpoint).toBe('POST /internal/streams/unit/{id}/_validate');
    expect(params.body.secrets).toEqual({
      [localElasticsearchCredentialName('local-es')]: UNIT_CHECK_KEY_PLACEHOLDER,
    });
  });

  it('lists warnings and unverified remote destinations once each', async () => {
    const { result } = renderCheck(
      verdict({
        valid: true,
        diagnostics: [
          { severity: 'warning', code: 'W1', message: 'Slow condition' },
          { severity: 'info', code: 'I1', message: 'Unused processor' },
          { severity: 'warning', code: 'W1', message: 'Slow condition' },
        ],
        remote_destinations_unverified: [
          { destination_id: 'r1', host: 'abc.elastic.cloud', reason: 'unreachable' },
        ],
      })
    );
    await waitFor(() =>
      expect(result.current).toEqual({
        status: 'valid',
        warnings: [
          'Slow condition',
          'Unused processor',
          'abc.elastic.cloud could not be reached. Check that the cluster is reachable and the API key can write.',
        ],
      })
    );
  });

  it('lists the errors of an invalid unit apart from its warnings and marks the nodes', async () => {
    const { result, onDiagnostics } = renderCheck(
      verdict({
        valid: false,
        diagnostics: [
          routeError,
          routeError,
          { severity: 'warning', code: 'W1', message: 'Slow condition' },
        ],
      })
    );
    await waitFor(() =>
      expect(result.current).toEqual({
        status: 'invalid',
        errors: ['bad condition'],
        warnings: ['Slow condition'],
      })
    );
    expect(onDiagnostics).toHaveBeenCalledTimes(1);
    expect(onDiagnostics).toHaveBeenCalledWith([routeError, routeError]);
  });

  it('says the map is not valid when the verdict names no error', async () => {
    const { result } = renderCheck(verdict({ valid: false, diagnostics: [] }));
    await waitFor(() =>
      expect(result.current).toEqual({
        status: 'invalid',
        errors: ['The map is not valid.'],
        warnings: [],
      })
    );
  });

  it('clears the marks of an earlier check once the unit is valid', async () => {
    const { result, onDiagnostics } = renderCheck(verdict({ valid: true, diagnostics: [] }));
    await waitFor(() => expect(result.current).toEqual({ status: 'valid', warnings: [] }));
    expect(onDiagnostics).toHaveBeenCalledWith([]);
  });

  it('shows a 400 from the route as an error', async () => {
    const { result, onDiagnostics } = renderCheck(
      jest.fn().mockRejectedValue(httpError(400, 'Credential [local-es-api-key] has no secret.'))
    );
    await waitFor(() =>
      expect(result.current).toEqual({
        status: 'invalid',
        errors: ['Credential [local-es-api-key] has no secret.'],
        warnings: [],
      })
    );
    expect(onDiagnostics).not.toHaveBeenCalled();
  });

  it.each([
    ['from Kibana', httpError(413, 'Payload content length greater than maximum allowed')],
    [
      'from a proxy with a plain text body',
      Object.assign(new Error('Payload Too Large'), {
        name: 'HttpFetchError',
        request: {},
        response: { status: 413 },
      }),
    ],
  ])('blocks Save when the map is too large for the route, %s', async (_, error) => {
    const { result } = renderCheck(jest.fn().mockRejectedValue(error));
    await waitFor(() =>
      expect(result.current).toEqual({
        status: 'invalid',
        errors: ['The map is too large to save. Remove some components and try again.'],
        warnings: [],
      })
    );
  });

  it.each([
    ['a server error', httpError(500, 'Internal Server Error')],
    ['a lost response', new TypeError('Failed to fetch')],
  ])('leaves the check to Save after %s', async (_, error) => {
    const { result } = renderCheck(jest.fn().mockRejectedValue(error));
    await waitFor(() => expect(result.current).toEqual({ status: 'unavailable' }));
  });

  it('aborts the request when the review closes', async () => {
    const validate = jest.fn(() => new Promise<never>(() => {}));
    const { result, rerender } = renderCheck(validate);
    const [[, , signal]] = validate.mock.calls as unknown as Array<[Unit, object, AbortSignal]>;
    expect(signal.aborted).toBe(false);

    rerender({ enabled: false });

    expect(signal.aborted).toBe(true);
    expect(result.current).toEqual({ status: 'idle' });
  });
});
