/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RequestHandlerContext } from '@kbn/core/server';

jest.mock('@kbn/search-connectors', () => ({
  ...jest.requireActual('@kbn/search-connectors'),
  fetchConnectorById: jest.fn(),
  fetchStreamingSyncJob: jest.fn(),
  installDeadLetterTemplate: jest.fn(),
}));
import {
  fetchConnectorById,
  fetchStreamingSyncJob,
  installDeadLetterTemplate,
} from '@kbn/search-connectors';

import { registerStreamingRoutes } from './streaming';
import { mockDependencies, MockRouter } from '../__mocks__';
import type { SearchConnectorsPluginSetupDependencies } from '../types';

const connectorWithDeadLetter = (values: Record<string, unknown>) => ({
  configuration: Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { value }])),
  id: 'connectorId',
  index_name: 'content-orders',
});

describe('streaming routes', () => {
  let mockRouter: MockRouter;
  const asCurrentUser = {};
  const context = {
    core: Promise.resolve({ elasticsearch: { client: { asCurrentUser } } }),
  } as unknown as jest.Mocked<RequestHandlerContext>;

  const register = (method: 'get' | 'post', path: string, isServerlessEnabled = false) => {
    mockRouter = new MockRouter({ context, method, path });
    registerStreamingRoutes({
      ...mockDependencies,
      cloud: { isServerlessEnabled } as SearchConnectorsPluginSetupDependencies['cloud'],
      router: mockRouter.router,
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('GET /internal/content_connectors/connectors/{connectorId}/streaming_sync_job', () => {
    beforeEach(() => {
      register('get', '/internal/content_connectors/connectors/{connectorId}/streaming_sync_job');
    });

    it('returns the streaming job', async () => {
      const syncJob = { id: 'connectorId-streaming', job_type: 'streaming' };
      (fetchStreamingSyncJob as jest.Mock).mockResolvedValue(syncJob);

      await mockRouter.callRoute({ params: { connectorId: 'connectorId' } });

      expect(fetchStreamingSyncJob).toHaveBeenCalledWith(asCurrentUser, 'connectorId');
      expect(mockRouter.response.ok).toHaveBeenCalledWith({ body: { syncJob } });
    });

    it('returns null when the connector has no streaming job', async () => {
      (fetchStreamingSyncJob as jest.Mock).mockResolvedValue(undefined);

      await mockRouter.callRoute({ params: { connectorId: 'connectorId' } });

      expect(mockRouter.response.ok).toHaveBeenCalledWith({ body: { syncJob: null } });
    });
  });

  describe('POST /internal/content_connectors/connectors/{connectorId}/dead_letter_template', () => {
    const path = '/internal/content_connectors/connectors/{connectorId}/dead_letter_template';

    it('returns 404 for an unknown connector', async () => {
      register('post', path);
      (fetchConnectorById as jest.Mock).mockResolvedValue(undefined);

      await mockRouter.callRoute({ params: { connectorId: 'connectorId' } });

      expect(mockRouter.response.customError).toHaveBeenCalledWith(
        expect.objectContaining({ statusCode: 404 })
      );
      expect(installDeadLetterTemplate).not.toHaveBeenCalled();
    });

    it('installs nothing when the dead letter stream is off', async () => {
      register('post', path);
      (fetchConnectorById as jest.Mock).mockResolvedValue(
        connectorWithDeadLetter({ dead_letter_enabled: false })
      );

      await mockRouter.callRoute({ params: { connectorId: 'connectorId' } });

      expect(installDeadLetterTemplate).not.toHaveBeenCalled();
      expect(mockRouter.response.ok).toHaveBeenCalledWith({ body: { installed: false } });
    });

    it('installs the template with the credentials of the user', async () => {
      register('post', path);
      const result = {
        dataStream: 'content-orders-dlq',
        installed: true,
        templateName: 'connectors-dlq-content-orders-dlq',
      };
      (fetchConnectorById as jest.Mock).mockResolvedValue(
        connectorWithDeadLetter({ dead_letter_enabled: true, dead_letter_retention: '12h' })
      );
      (installDeadLetterTemplate as jest.Mock).mockResolvedValue(result);

      await mockRouter.callRoute({ params: { connectorId: 'connectorId' } });

      expect(installDeadLetterTemplate).toHaveBeenCalledWith(
        asCurrentUser,
        { dataStream: 'content-orders-dlq', retention: '12h' },
        { includeSettings: true }
      );
      expect(mockRouter.response.ok).toHaveBeenCalledWith({ body: result });
    });

    it('leaves the index settings out on Serverless', async () => {
      register('post', path, true);
      (fetchConnectorById as jest.Mock).mockResolvedValue(
        connectorWithDeadLetter({ dead_letter_enabled: true })
      );
      (installDeadLetterTemplate as jest.Mock).mockResolvedValue({ installed: true });

      await mockRouter.callRoute({ params: { connectorId: 'connectorId' } });

      expect(installDeadLetterTemplate).toHaveBeenCalledWith(
        asCurrentUser,
        { dataStream: 'content-orders-dlq', retention: '7d' },
        { includeSettings: false }
      );
    });

    it('names the missing privilege when the user may not manage index templates', async () => {
      register('post', path);
      (fetchConnectorById as jest.Mock).mockResolvedValue(
        connectorWithDeadLetter({ dead_letter_enabled: true })
      );
      (installDeadLetterTemplate as jest.Mock).mockRejectedValue({ meta: { statusCode: 403 } });

      await mockRouter.callRoute({ params: { connectorId: 'connectorId' } });

      expect(mockRouter.response.customError).toHaveBeenCalledWith({
        body: {
          attributes: { error_code: 'unauthorized' },
          message: expect.stringContaining('manage_index_templates'),
        },
        statusCode: 403,
      });
    });

    it('passes on the reason when Elasticsearch refuses the template', async () => {
      register('post', path);
      (fetchConnectorById as jest.Mock).mockResolvedValue(
        connectorWithDeadLetter({ dead_letter_enabled: true, dead_letter_retention: 'soon' })
      );
      (installDeadLetterTemplate as jest.Mock).mockRejectedValue({
        meta: { body: { error: { reason: 'failed to parse [soon]' } }, statusCode: 400 },
      });

      await mockRouter.callRoute({ params: { connectorId: 'connectorId' } });

      expect(mockRouter.response.customError).toHaveBeenCalledWith({
        body: {
          attributes: { error_code: 'parameter_conflict' },
          message: expect.stringContaining('failed to parse [soon]'),
        },
        statusCode: 400,
      });
    });
  });
});
