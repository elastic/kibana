/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-internal/mocks';
import { KibanaApiCallError } from '@kbn/workflows-extensions/server';
import { dispatchResponseAction } from './dispatch';
import { ENDPOINT_ROUTE_ERROR_CODES } from '../../../../../endpoint/errors';

const callKibanaApi = jest.fn();
const contextManager = {
  callKibanaApi,
  getFakeRequest: jest.fn(() => httpServerMock.createKibanaRequest()),
  getContext: jest.fn(),
  renderInputTemplate: <T>(value: T): T => value,
  getScopedEsClient: jest.fn(() => elasticsearchServiceMock.createElasticsearchClient()),
};
const logger = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
const reply = (details: object) => ({ status: 200, headers: {}, body: { data: details } });

beforeEach(() => callKibanaApi.mockReset());

describe('dispatchResponseAction', () => {
  it('should reject an unsupported capability after the history probe and make exactly one POST', async () => {
    callKibanaApi.mockResolvedValueOnce(reply({})).mockRejectedValueOnce(
      new KibanaApiCallError({
        status: 400,
        headers: {},
        message: 'unsupported',
        body: { attributes: { code: ENDPOINT_ROUTE_ERROR_CODES.UNSUPPORTED_AGENT_CAPABILITY } },
      })
    );
    expect(
      await dispatchResponseAction(
        { contextManager, logger },
        {
          path: '/test',
          stepId: 'test',
          privilege: 'canKillProcess',
          input: {
            endpointIds: ['a'],
            waitMs: 1000,
            body: { endpoint_ids: ['a'], agent_type: 'endpoint', parameters: { pid: 42 } },
          },
        }
      )
    ).toMatchObject({
      kind: 'rejected',
      error: { details: { code: 'UNSUPPORTED_AGENT_CAPABILITY' } },
    });
    expect(callKibanaApi.mock.calls.map(([request]) => request.method)).toEqual(['GET', 'POST']);
    expect(callKibanaApi).toHaveBeenLastCalledWith(
      expect.objectContaining({ body: expect.objectContaining({ parameters: { pid: 42 } }) })
    );
  });
});
