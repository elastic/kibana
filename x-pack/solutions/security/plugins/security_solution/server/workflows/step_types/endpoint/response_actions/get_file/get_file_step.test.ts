/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { KibanaApiCallError } from '@kbn/workflows-extensions/server';
import type { StepHandlerContext } from '@kbn/workflows-extensions/server';
import { GET_FILE_ROUTE } from '../../../../../../common/endpoint/constants';
import {
  getEndpointFileOutputSchema,
  type GetEndpointFileInput,
  type getEndpointFileInputSchema,
} from '../../../../../../common/workflows/step_types/endpoint/response_actions/get_file/get_file_step_common';
import {
  RESPONSE_ACTION_STEP_POLL_POLICY,
  RESPONSE_ACTION_STEP_POLL_CEILINGS,
} from '../poll_settings';
import { ENDPOINT_ROUTE_ERROR_CODES } from '../../../../../endpoint/errors';
import type { ResponseActionStepState } from '../shared/dispatch';
import { createGetEndpointFileStepDefinition } from './get_file_step';

const apiError = (status: number, attributes?: object) =>
  new KibanaApiCallError({
    status,
    body: { message: 'refused', attributes },
    headers: {},
    message: 'refused',
  });
const reply = (data: object) => ({ status: 200, headers: {}, body: { data } });

describe('get file operations step', () => {
  let definition: ReturnType<typeof createGetEndpointFileStepDefinition>;
  let context: StepHandlerContext<typeof getEndpointFileInputSchema>;
  const callKibanaApi = jest.fn();
  const path = ' /etc/hosts ';
  const initialInput = { path, endpoint_ids: ['a'] };
  const posts = () =>
    callKibanaApi.mock.calls.filter(
      ([request]) => request.method === 'POST' && request.path === GET_FILE_ROUTE
    );
  const start = async (input: GetEndpointFileInput = initialInput) => {
    if (!definition.start) throw new Error('Missing start');
    const result = await definition.start({ ...context, input });
    if (result?.output)
      expect(getEndpointFileOutputSchema.parse(result.output)).toEqual(result.output);
    return result;
  };
  const poll = async (state: ResponseActionStepState) => {
    const result = await definition.poll({ ...context, state, attempt: 1 });
    if (result?.output)
      expect(getEndpointFileOutputSchema.parse(result.output)).toEqual(result.output);
    expect(result).not.toHaveProperty('error');
    return result;
  };
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-01T00:00:00.000Z'));
    callKibanaApi
      .mockReset()
      .mockImplementation(async ({ method }) =>
        method === 'POST' ? reply({ id: 'action-1', agents: ['a'] }) : reply({})
      );
    definition = createGetEndpointFileStepDefinition();
    context = {
      input: { ...initialInput },
      rawInput: initialInput,
      config: {},
      stepId: 'collect',
      stepType: 'security.getEndpointFile',
      abortSignal: new AbortController().signal,
      logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
      contextManager: {
        callKibanaApi,
        getFakeRequest: jest.fn(() => httpServerMock.createKibanaRequest()),
        getContext: jest.fn(),
        renderInputTemplate: (value) => value,
        getScopedEsClient: jest.fn(() => elasticsearchServiceMock.createElasticsearchClient()),
      },
    };
  });
  afterEach(() => jest.useRealTimers());

  it('dispatches only the path and uses a 30 minute deadline', async () => {
    const extra = { ...initialInput, force: true, paths: ['other'], export: {} };
    const started = await start(extra);
    if (!started || !('state' in started) || !started.state) throw new Error('Missing state');
    const state = started.state;
    expect(posts()).toEqual([
      [
        {
          method: 'POST',
          path: GET_FILE_ROUTE,
          headers: { 'elastic-api-version': '2023-10-31' },
          body: { parameters: { path }, endpoint_ids: ['a'], agent_type: 'endpoint' },
        },
      ],
    ]);
    expect(Date.parse(state.deadline_at) - Date.parse(state.started_at)).toBe(30 * 60_000);
    expect(definition.ceilings).toEqual(RESPONSE_ACTION_STEP_POLL_CEILINGS.retrieve);
    expect(definition.policy).toEqual(RESPONSE_ACTION_STEP_POLL_POLICY);
  });

  it('refuses when the history probe returns 403', async () => {
    callKibanaApi.mockRejectedValueOnce(apiError(403));
    expect(await start()).toMatchObject({
      error: {
        details: {
          code: 'MISSING_PRIVILEGE',
          privilege: 'canReadActionsLogManagement',
        },
      },
    });
    expect(posts()).toHaveLength(0);
  });

  it('maps POST 403 to the file operations privilege', async () => {
    callKibanaApi.mockResolvedValueOnce(reply({})).mockRejectedValueOnce(apiError(403));
    expect(await start()).toMatchObject({
      error: {
        type: 'PermissionError',
        details: {
          code: 'MISSING_PRIVILEGE',
          privilege: 'canWriteFileOperations',
          status: 403,
        },
      },
    });
  });

  it('rejects whitespace before dispatch', async () => {
    expect(await start({ ...initialInput, path: ' ' })).toMatchObject({
      error: { details: { code: 'INVALID_INPUT' } },
    });
    expect(callKibanaApi).not.toHaveBeenCalled();
  });
  it('maps unsupported capability', async () => {
    callKibanaApi
      .mockResolvedValueOnce(reply({}))
      .mockRejectedValueOnce(
        apiError(400, { code: ENDPOINT_ROUTE_ERROR_CODES.UNSUPPORTED_AGENT_CAPABILITY })
      );
    expect(await start()).toMatchObject({
      error: { details: { code: 'UNSUPPORTED_AGENT_CAPABILITY' } },
    });
  });
  it.each(['success', 'failed', 'partial'])(
    'reports %s and exposes files only for successful hosts',
    async (status) => {
      const agents = status === 'partial' ? ['a', 'b'] : ['a'];
      callKibanaApi
        .mockResolvedValueOnce(reply({}))
        .mockResolvedValueOnce(reply({ id: 'action-1', agents }));
      const started = await start({ ...initialInput, endpoint_ids: agents });
      if (!started || !('state' in started) || !started.state) throw new Error('Missing state');
      const succeeded = (id: string) => id === 'a' && status !== 'failed';
      callKibanaApi.mockResolvedValueOnce(
        reply({
          agents,
          agentType: 'endpoint',
          agentState: Object.fromEntries(
            agents.map((id) => [
              id,
              {
                isCompleted: true,
                wasSuccessful: succeeded(id),
                errors: succeeded(id) ? [] : ['Too big'],
              },
            ])
          ),
          outputs: Object.fromEntries(
            agents.map((id) => [
              id,
              {
                content: {
                  contents: [{ path }],
                  zip_size: 10,
                  // A failed host can still carry content: the mapper must drop it by status.
                  code: succeeded(id) ? 'ra_get-file_success_done' : 'ra_get-file_error_too-big',
                },
              },
            ])
          ),
        })
      );
      const result = await poll(started.state);
      expect(result?.output?.status).toBe(status);
      agents.forEach((id, index) => {
        const host = result?.output?.results[index];
        if (succeeded(id)) {
          expect(host).toMatchObject({
            status: 'success',
            files: [{ path }],
            zip_size: 10,
            download_uri: '/api/endpoint/action/action-1/file/action-1.a/download',
          });
        } else {
          expect(host).toMatchObject({ status: 'failed', error: 'Too big' });
          for (const key of ['files', 'download_uri', 'zip_size', 'files_truncated'])
            expect(host).not.toHaveProperty(key);
        }
      });
    }
  );
});
