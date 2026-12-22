/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import { getSuccessfulSignalUpdateResponse } from '../../__mocks__/request_responses';
import type { SecuritySolutionRequestHandlerContextMock } from '../../__mocks__/request_context';
import { requestContextMock } from '../../__mocks__';
import { getUpdateAlertAssigneesScript, updateAlertsAssignees } from './update_alerts_assignees';

describe('updateAlertsAssignees', () => {
  let context: SecuritySolutionRequestHandlerContextMock;

  const defaultArgs = {
    index: '.alerts-security.alerts-default',
    ids: ['somefakeid1', 'somefakeid2'],
    assignees: {
      add: ['user1', 'user2'],
      remove: [],
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    ({ context } = requestContextMock.createTools());
    context.core.elasticsearch.client.asCurrentUser.updateByQuery.mockResponse(
      getSuccessfulSignalUpdateResponse()
    );
  });

  afterEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
  });

  it('returns the updateByQuery response', async () => {
    const result = await updateAlertsAssignees({
      ...defaultArgs,
      context: requestContextMock.convertContext(context),
    });

    expect(result).toEqual(getSuccessfulSignalUpdateResponse());
  });

  it('queries by the provided IDs', async () => {
    await updateAlertsAssignees({
      ...defaultArgs,
      context: requestContextMock.convertContext(context),
    });

    expect(context.core.elasticsearch.client.asCurrentUser.updateByQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        index: '.alerts-security.alerts-default',
        query: {
          bool: {
            filter: { terms: { _id: ['somefakeid1', 'somefakeid2'] } },
          },
        },
      })
    );
  });

  it('updates on multiple indices pattern', async () => {
    const index = [
      '.alerts-security.alerts-default',
      '.alerts-security.attack.discovery.alerts-default',
    ];

    await updateAlertsAssignees({
      ...defaultArgs,
      context: requestContextMock.convertContext(context),
      index,
    });

    expect(context.core.elasticsearch.client.asCurrentUser.updateByQuery).toHaveBeenCalledWith(
      expect.objectContaining({ index })
    );
  });

  it('rejects when updateByQuery throws', async () => {
    context.core.elasticsearch.client.asCurrentUser.updateByQuery.mockRejectedValue(
      new Error('Test error')
    );

    await expect(
      updateAlertsAssignees({
        ...defaultArgs,
        context: requestContextMock.convertContext(context),
      })
    ).rejects.toThrow('Test error');
  });

  describe('selecting alerts by query', () => {
    const query = { bool: { filter: [{ term: { 'kibana.alert.workflow_status': 'open' } }] } };
    const queryArgs = {
      index: defaultArgs.index,
      assignees: defaultArgs.assignees,
      query,
    };

    it('filters on the query instead of on ids', async () => {
      await updateAlertsAssignees({
        ...queryArgs,
        context: requestContextMock.convertContext(context),
      });

      expect(context.core.elasticsearch.client.asCurrentUser.updateByQuery).toHaveBeenCalledWith(
        expect.objectContaining({ query: { bool: { filter: query } } })
      );
    });

    it('proceeds on version conflicts by default', async () => {
      await updateAlertsAssignees({
        ...queryArgs,
        context: requestContextMock.convertContext(context),
      });

      expect(context.core.elasticsearch.client.asCurrentUser.updateByQuery).toHaveBeenCalledWith(
        expect.objectContaining({ conflicts: 'proceed' })
      );
    });

    it('aborts on version conflicts when asked to', async () => {
      // Encoding WHY: `abort` is not the default, so this is the only cover for the caller's
      // value reaching Elasticsearch at all.
      await updateAlertsAssignees({
        ...queryArgs,
        conflicts: 'abort',
        context: requestContextMock.convertContext(context),
      });

      expect(context.core.elasticsearch.client.asCurrentUser.updateByQuery).toHaveBeenCalledWith(
        expect.objectContaining({ conflicts: 'abort' })
      );
    });

    it('does not set conflicts when selecting by ids', async () => {
      // Encoding WHY: the ids request must stay exactly as it was before the query option.
      await updateAlertsAssignees({
        ...defaultArgs,
        context: requestContextMock.convertContext(context),
      });

      const [request] = context.core.elasticsearch.client.asCurrentUser.updateByQuery.mock.calls[0];
      expect(request).not.toHaveProperty('conflicts');
    });

    it('sends the runtime mappings to Elasticsearch', async () => {
      // The query can use a field that the alerts index does not map. Without the mappings,
      // Elasticsearch matches no alert. The request is successful but changes nothing.
      const runtimeMappings = { 'threat.score': { type: 'long' as const } };

      await updateAlertsAssignees({
        ...queryArgs,
        runtimeMappings,
        context: requestContextMock.convertContext(context),
      });

      expect(context.core.elasticsearch.client.asCurrentUser.updateByQuery).toHaveBeenCalledWith(
        expect.objectContaining({ runtime_mappings: runtimeMappings })
      );
    });

    it('omits runtime_mappings when the request holds none', async () => {
      await updateAlertsAssignees({
        ...queryArgs,
        context: requestContextMock.convertContext(context),
      });

      const [request] = context.core.elasticsearch.client.asCurrentUser.updateByQuery.mock.calls[0];
      expect(request).not.toHaveProperty('runtime_mappings');
    });

    it('logs one alert_update intent event for the query', async () => {
      const auditLogger = context.securitySolution.getAuditLogger();

      await updateAlertsAssignees({
        ...queryArgs,
        context: requestContextMock.convertContext(context),
      });

      expect(auditLogger?.log).toHaveBeenCalledTimes(1);
      expect(auditLogger?.log).toHaveBeenCalledWith(
        expect.objectContaining({
          // Encoding WHY: the audit record must name assignees, not the status it used to say.
          message: `User is updating alerts. Bulk updating assignees for alerts matching query: ${JSON.stringify(
            query
          )}`,
          event: expect.objectContaining({ action: 'alert_update', outcome: 'unknown' }),
        })
      );
    });

    it('rejects when updateByQuery throws', async () => {
      context.core.elasticsearch.client.asCurrentUser.updateByQuery.mockRejectedValue(
        new Error('Test error')
      );

      await expect(
        updateAlertsAssignees({
          ...queryArgs,
          context: requestContextMock.convertContext(context),
        })
      ).rejects.toThrow('Test error');
    });
  });

  describe('audit events', () => {
    it('logs one alert_update intent event per id before updateByQuery', async () => {
      const auditLogger = context.securitySolution.getAuditLogger();

      await updateAlertsAssignees({
        ...defaultArgs,
        context: requestContextMock.convertContext(context),
      });

      expect(auditLogger?.log).toHaveBeenNthCalledWith(1, {
        message: 'User is updating alert [id=somefakeid1]',
        event: {
          action: 'alert_update',
          category: ['database'],
          type: ['change'],
          outcome: 'unknown',
        },
        error: undefined,
      });
      expect(auditLogger?.log).toHaveBeenNthCalledWith(2, {
        message: 'User is updating alert [id=somefakeid2]',
        event: {
          action: 'alert_update',
          category: ['database'],
          type: ['change'],
          outcome: 'unknown',
        },
        error: undefined,
      });
    });

    it('logs a bulk failure for partial Elasticsearch responses', async () => {
      const auditLogger = context.securitySolution.getAuditLogger();
      context.core.elasticsearch.client.asCurrentUser.updateByQuery.mockResponse({
        ...getSuccessfulSignalUpdateResponse(),
        failures: [
          {
            id: 'alert-1',
            index: '.alerts-security.alerts-default',
            cause: { type: 'illegal_argument_exception', reason: 'document rejected' },
            status: 400,
          },
        ],
      });

      await updateAlertsAssignees({
        ...defaultArgs,
        context: requestContextMock.convertContext(context),
      });

      expect(auditLogger?.log).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Failed attempt to update alerts',
          event: expect.objectContaining({ action: 'alert_update', outcome: 'failure' }),
          error: expect.objectContaining({ message: 'Alert update had 1 document failure(s)' }),
        })
      );
    });

    it('logs a bulk failure, not a failure per id, when Elasticsearch throws for a partial update', async () => {
      // Elasticsearch answers an update that has failures with an error status. A part of the
      // alerts did change, so a failure event for each id is not true.
      const auditLogger = context.securitySolution.getAuditLogger();
      const body = {
        ...getSuccessfulSignalUpdateResponse(),
        total: 2,
        updated: 1,
        failures: [
          {
            id: 'somefakeid2',
            index: '.alerts-security.alerts-default',
            cause: { type: 'cluster_block_exception', reason: 'index blocked' },
            status: 403,
          },
        ],
      };
      context.core.elasticsearch.client.asCurrentUser.updateByQuery.mockRejectedValue(
        new errors.ResponseError(
          elasticsearchClientMock.createApiResponse({ statusCode: 403, body })
        )
      );

      await expect(
        updateAlertsAssignees({
          ...defaultArgs,
          context: requestContextMock.convertContext(context),
        })
      ).rejects.toThrow();

      expect(auditLogger?.log).toHaveBeenCalledWith(
        expect.objectContaining({
          error: expect.objectContaining({ message: 'Alert update had 1 document failure(s)' }),
        })
      );
      expect(auditLogger?.log).not.toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Failed attempt to update alert [id=somefakeid1]' })
      );
    });

    it('logs a failure event per id and rethrows when updateByQuery rejects', async () => {
      const auditLogger = context.securitySolution.getAuditLogger();
      context.core.elasticsearch.client.asCurrentUser.updateByQuery.mockRejectedValue(
        new Error('Test error')
      );

      await expect(
        updateAlertsAssignees({
          ...defaultArgs,
          context: requestContextMock.convertContext(context),
        })
      ).rejects.toThrow('Test error');

      expect(auditLogger?.log).toHaveBeenCalledWith({
        message: 'Failed attempt to update alert [id=somefakeid1]',
        event: {
          action: 'alert_update',
          category: ['database'],
          type: ['change'],
          outcome: 'failure',
        },
        error: {
          code: 'Error',
          message: 'Test error',
        },
      });
    });

    it('does not throw when getAuditLogger returns undefined', async () => {
      context.securitySolution.getAuditLogger.mockReturnValue(undefined);

      await expect(
        updateAlertsAssignees({
          ...defaultArgs,
          context: requestContextMock.convertContext(context),
        })
      ).resolves.toEqual(getSuccessfulSignalUpdateResponse());
    });
  });

  describe('getUpdateAlertAssigneesScript', () => {
    it('deduplicates and maps the assignees to add/remove', () => {
      const script = getUpdateAlertAssigneesScript({
        add: ['new-user', 'new-user'],
        remove: ['old-user'],
      });

      expect(script.params).toEqual({
        assigneesToAdd: ['new-user'],
        assigneesToRemove: ['old-user'],
      });
    });
  });
});
