/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { getSetAlertAssigneesRequestMock } from '../../../../../common/api/detection_engine/alert_assignees/mocks';
import { SetAlertAssigneesRequestBody } from '../../../../../common/api/detection_engine/alert_assignees';
import { DETECTION_ENGINE_ALERT_ASSIGNEES_URL } from '../../../../../common/constants';
import { requestContextMock, serverMock, requestMock } from '../__mocks__';
import type { SecuritySolutionRequestHandlerContextMock } from '../__mocks__/request_context';
import { getSuccessfulSignalUpdateResponse } from '../__mocks__/request_responses';
import { setAlertAssigneesRoute } from './set_alert_assignees_route';
import type { SecuritySolutionEventBus } from '../../../../events/event_bus';
import {
  MAX_ALERTS_PER_TRIGGER,
  MAX_ASSIGNEE_UID_LENGTH,
  MAX_ASSIGNEES_PER_OPERATION,
} from '../../../../../common/workflows/triggers';
import { MAX_ASSIGNEES_PER_REQUEST } from '../../../../../common/api/detection_engine';
import { MAX_RUNTIME_FIELDS_PER_REQUEST } from './alert_query_runtime_mappings';

const openAlertsQuery = {
  bool: { filter: [{ term: { 'kibana.alert.workflow_status': 'open' } }] },
};

const userIds = (count: number): string[] =>
  Array.from({ length: count }, (_unused, index) => `user-${index}`);

const getQueryRequestBody = (overrides: Record<string, unknown> = {}) => ({
  assignees: { add: ['assignee-id-1'], remove: [] },
  query: openAlertsQuery,
  ...overrides,
});

describe('setAlertAssigneesRoute', () => {
  let server: ReturnType<typeof serverMock.create>;
  let request: ReturnType<typeof requestMock.create>;
  let context: SecuritySolutionRequestHandlerContextMock;

  beforeEach(() => {
    jest.clearAllMocks();
    server = serverMock.create();
    ({ context } = requestContextMock.createTools());
    setAlertAssigneesRoute(server.router);
  });

  afterEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
  });

  describe('OpenAPI metadata', () => {
    test('keeps the body validator readable by the OpenAPI generator', () => {
      // The generator recovers the Zod schema from `_sourceSchema` on the validator. The selector
      // check wraps that validator, so the wrapper must carry the property, or the route documents
      // an empty request body.
      const route = server.router.versioned.getRoute('post', DETECTION_ENGINE_ALERT_ASSIGNEES_URL);
      const { validate } = Object.values(route.versions)[0].config;
      if (!validate || typeof validate === 'function' || !validate.request) {
        throw new Error('Expected an inline validation object on the route');
      }

      expect(validate.request.body).toHaveProperty('_sourceSchema', SetAlertAssigneesRequestBody);
    });
  });

  describe('happy path', () => {
    test('returns 200 when adding/removing empty arrays of assignees', async () => {
      request = requestMock.create({
        method: 'post',
        path: DETECTION_ENGINE_ALERT_ASSIGNEES_URL,
        body: getSetAlertAssigneesRequestMock(['assignee-id-1'], ['assignee-id-2'], ['alert-id']),
      });

      context.core.elasticsearch.client.asCurrentUser.updateByQuery.mockResponse(
        getSuccessfulSignalUpdateResponse()
      );

      const response = await server.inject(request, requestContextMock.convertContext(context));

      expect(response.status).toEqual(200);
      const auditLogger = context.securitySolution.getAuditLogger();
      expect(auditLogger?.log).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'User is updating alert [id=alert-id]',
          event: expect.objectContaining({ action: 'alert_update' }),
        })
      );
    });
  });

  describe('validation', () => {
    test('returns 400 if duplicate assignees are in both the add and remove arrays', async () => {
      request = requestMock.create({
        method: 'post',
        path: DETECTION_ENGINE_ALERT_ASSIGNEES_URL,
        body: getSetAlertAssigneesRequestMock(['assignee-id-1'], ['assignee-id-1'], ['test-id']),
      });

      context.core.elasticsearch.client.asCurrentUser.updateByQuery.mockResponse(
        getSuccessfulSignalUpdateResponse()
      );

      const response = await server.inject(request, requestContextMock.convertContext(context));

      context.core.elasticsearch.client.asCurrentUser.updateByQuery.mockRejectedValue(
        new Error('Test error')
      );

      expect(response.body).toEqual({
        message: [
          `Duplicate assignees [\"assignee-id-1\"] were found in the add and remove parameters.`,
        ],
        status_code: 400,
      });
    });

    test('accepts more assignees than the limit when selecting by ids', async () => {
      // The `ids` path is public and unrestrained today. The limit belongs to the new `query` path
      // only, so an existing caller keeps working.
      request = requestMock.create({
        method: 'post',
        path: DETECTION_ENGINE_ALERT_ASSIGNEES_URL,
        body: getSetAlertAssigneesRequestMock(
          userIds(MAX_ASSIGNEES_PER_REQUEST + 1),
          [],
          ['alert-id']
        ),
      });

      context.core.elasticsearch.client.asCurrentUser.updateByQuery.mockResponse(
        getSuccessfulSignalUpdateResponse()
      );

      const response = await server.inject(request, requestContextMock.convertContext(context));

      expect(response.status).toEqual(200);
    });

    test('rejects if no alert ids are provided', async () => {
      request = requestMock.create({
        method: 'post',
        path: DETECTION_ENGINE_ALERT_ASSIGNEES_URL,
        body: getSetAlertAssigneesRequestMock(['assignee-id-1'], ['assignee-id-2']),
      });

      const result = server.validate(request);

      expect(result.badRequest).toHaveBeenCalledWith(
        'ids: Too small: expected array to have >=1 items'
      );
    });

    test('rejects if empty string provided as an alert id', async () => {
      request = requestMock.create({
        method: 'post',
        path: DETECTION_ENGINE_ALERT_ASSIGNEES_URL,
        body: getSetAlertAssigneesRequestMock(['assignee-id-1'], ['assignee-id-2'], ['']),
      });

      const result = server.validate(request);

      expect(result.badRequest).toHaveBeenCalledWith(
        'ids.0: Too small: expected string to have >=1 characters, ids.0: No empty strings allowed'
      );
    });
  });

  describe('selecting alerts by query', () => {
    const postQuery = (body: Record<string, unknown>) =>
      requestMock.create({ method: 'post', path: DETECTION_ENGINE_ALERT_ASSIGNEES_URL, body });

    beforeEach(() => {
      context.core.elasticsearch.client.asCurrentUser.updateByQuery.mockResponse(
        getSuccessfulSignalUpdateResponse()
      );
    });

    test('returns 200 and updates every alert the query matches', async () => {
      const response = await server.inject(
        postQuery(getQueryRequestBody()),
        requestContextMock.convertContext(context)
      );

      expect(response.status).toEqual(200);
      expect(context.core.elasticsearch.client.asCurrentUser.updateByQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          query: { bool: { filter: openAlertsQuery } },
          conflicts: 'proceed',
        })
      );
    });

    test('passes conflicts through to Elasticsearch', async () => {
      await server.inject(
        postQuery(getQueryRequestBody({ conflicts: 'abort' })),
        requestContextMock.convertContext(context)
      );

      expect(context.core.elasticsearch.client.asCurrentUser.updateByQuery).toHaveBeenCalledWith(
        expect.objectContaining({ conflicts: 'abort' })
      );
    });

    test('rejects a request that has both ids and query', () => {
      // The generated union accepts both keys and silently drops one. The caller could then assign
      // far more or fewer alerts than they meant to.
      const result = server.validate(postQuery(getQueryRequestBody({ ids: ['alert-id'] })));

      expect(result.badRequest).toHaveBeenCalledWith(
        'Either ids or query must be provided and not both in the same request.'
      );
    });

    test('rejects a request that has neither ids nor query', () => {
      const result = server.validate(
        postQuery({ assignees: { add: ['assignee-id-1'], remove: [] } })
      );

      expect(result.badRequest).toHaveBeenCalledWith(
        'Either ids or query must be provided and not both in the same request.'
      );
    });

    test('rejects an unknown conflicts value', () => {
      const result = server.validate(postQuery(getQueryRequestBody({ conflicts: 'ignore' })));

      expect(result.badRequest).toHaveBeenCalledWith(
        'conflicts: Invalid option: expected one of "abort"|"proceed"'
      );
    });

    test('names only the query when the query is not an object', () => {
      // The union reported the missing `ids` of the other branch too, which asked a caller who
      // sent a query to correct a key they never used.
      const result = server.validate(postQuery(getQueryRequestBody({ query: 123 })));

      expect(result.badRequest).toHaveBeenCalledWith(
        'query: Invalid input: expected object, received number'
      );
    });

    test('names the missing assignees once', () => {
      // Both branches hold `assignees`, so the union reported the same error twice.
      const result = server.validate(postQuery({ query: openAlertsQuery }));

      expect(result.badRequest).toHaveBeenCalledWith(
        'assignees: Invalid input: expected object, received undefined'
      );
    });

    test('returns 400 when the same assignee is in both the add and remove arrays', async () => {
      const response = await server.inject(
        postQuery(
          getQueryRequestBody({ assignees: { add: ['assignee-id-1'], remove: ['assignee-id-1'] } })
        ),
        requestContextMock.convertContext(context)
      );

      expect(response.status).toEqual(400);
      expect(context.core.elasticsearch.client.asCurrentUser.updateByQuery).not.toHaveBeenCalled();
    });

    test('returns 400 when the request holds more assignees than the limit', async () => {
      // The prefetch builds one clause for each assignee to add and the update script carries both
      // lists to every matched alert, so the query path must be restrained.
      const response = await server.inject(
        postQuery(
          getQueryRequestBody({
            assignees: { add: userIds(MAX_ASSIGNEES_PER_REQUEST + 1), remove: [] },
          })
        ),
        requestContextMock.convertContext(context)
      );

      expect(response.status).toEqual(400);
      expect(context.core.elasticsearch.client.asCurrentUser.updateByQuery).not.toHaveBeenCalled();
    });

    test('sends the runtime mappings to Elasticsearch', async () => {
      // The query can use a data view runtime field. Without the mappings, Elasticsearch
      // matches no alert. The request is successful but changes nothing.
      const converted = {
        'threat.score': {
          type: 'long',
          on_script_error: 'continue',
          script: { source: 'emit(1)' },
        },
      };

      await server.inject(
        postQuery(
          getQueryRequestBody({
            runtime_mappings: {
              'threat.score': { type: 'long', script: { source: 'emit(1)' } },
            },
          })
        ),
        requestContextMock.convertContext(context)
      );

      expect(context.core.elasticsearch.client.asCurrentUser.updateByQuery).toHaveBeenCalledWith(
        expect.objectContaining({ runtime_mappings: converted })
      );
    });

    test('returns 400 when the request holds more runtime fields than the limit', async () => {
      // Each entry runs a script on every alert that the query matches. The count has a limit.
      const runtimeMappings = Object.fromEntries(
        userIds(MAX_RUNTIME_FIELDS_PER_REQUEST + 1).map((name) => [name, { type: 'long' }])
      );

      const response = await server.inject(
        postQuery(getQueryRequestBody({ runtime_mappings: runtimeMappings })),
        requestContextMock.convertContext(context)
      );

      expect(response.status).toEqual(400);
      expect(context.core.elasticsearch.client.asCurrentUser.updateByQuery).not.toHaveBeenCalled();
    });

    test('returns 500 if Elasticsearch throws', async () => {
      context.core.elasticsearch.client.asCurrentUser.updateByQuery.mockRejectedValue(
        new Error('Test error')
      );

      const response = await server.inject(
        postQuery(getQueryRequestBody()),
        requestContextMock.convertContext(context)
      );

      expect(response.body).toEqual({ message: 'Test error', status_code: 500 });
    });
  });

  describe('500s', () => {
    test('returns 500 if asCurrentUser throws error', async () => {
      request = requestMock.create({
        method: 'post',
        path: DETECTION_ENGINE_ALERT_ASSIGNEES_URL,
        body: getSetAlertAssigneesRequestMock(['assignee-id-1'], ['assignee-id-2'], ['test-id']),
      });

      context.core.elasticsearch.client.asCurrentUser.updateByQuery.mockRejectedValue(
        new Error('Test error')
      );

      const response = await server.inject(request, requestContextMock.convertContext(context));

      expect(response.body).toEqual({
        message: 'Test error',
        status_code: 500,
      });
    });
  });

  describe('workflow trigger emission', () => {
    let mockEventBus: { emitAlertAssigneesChanged: jest.Mock };

    beforeEach(() => {
      server = serverMock.create();
      mockEventBus = { emitAlertAssigneesChanged: jest.fn() };
      setAlertAssigneesRoute(server.router, mockEventBus as unknown as SecuritySolutionEventBus);
      context.core.elasticsearch.client.asCurrentUser.updateByQuery.mockResponse(
        getSuccessfulSignalUpdateResponse()
      );
      // alert-1 has no current assignees, so adding 'user-1' would change it.
      context.core.elasticsearch.client.asCurrentUser.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'alert-1',
              _index: '.alerts-security.alerts-default-default',
              _source: { 'kibana.alert.workflow_assignee_ids': [] },
            },
          ],
          total: { value: 1, relation: 'eq' },
          max_score: null,
        },
        took: 1,
        timed_out: false,
        _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      } as estypes.SearchResponse);
    });

    test('emits alertAssigneesChanged after a successful update', async () => {
      request = requestMock.create({
        method: 'post',
        path: DETECTION_ENGINE_ALERT_ASSIGNEES_URL,
        body: getSetAlertAssigneesRequestMock(['user-1'], [], ['alert-1']),
      });
      await server.inject(request, requestContextMock.convertContext(context));
      await new Promise((r) => setTimeout(r, 0));
      expect(mockEventBus.emitAlertAssigneesChanged).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          alertIds: ['alert-1'],
          assigneesAdded: ['user-1'],
          assigneesRemoved: [],
          truncated: false,
        })
      );
    });

    test('reports the version conflicts of a partial update', async () => {
      // Elasticsearch changed some alerts and skipped others. The list of IDs is not correct.
      // The count is the only signal of this for a workflow.
      context.core.elasticsearch.client.asCurrentUser.updateByQuery.mockResponse({
        ...getSuccessfulSignalUpdateResponse(),
        updated: 1,
        version_conflicts: 2,
      });
      request = requestMock.create({
        method: 'post',
        path: DETECTION_ENGINE_ALERT_ASSIGNEES_URL,
        body: getSetAlertAssigneesRequestMock(['user-1'], [], ['alert-1']),
      });
      await server.inject(request, requestContextMock.convertContext(context));
      await new Promise((r) => setTimeout(r, 0));
      expect(mockEventBus.emitAlertAssigneesChanged).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ versionConflicts: 2 })
      );
    });

    test('reports the failed updates of a partial update', async () => {
      // A failure is not a version conflict. Elasticsearch did not accept the write. Both
      // results make the list of IDs incorrect, so the event has a count of each.
      context.core.elasticsearch.client.asCurrentUser.updateByQuery.mockResponse({
        ...getSuccessfulSignalUpdateResponse(),
        updated: 1,
        failures: [
          {
            index: '.alerts-security.alerts-default-default',
            id: 'alert-2',
            status: 409,
            cause: { type: 'version_conflict_engine_exception', reason: 'conflict' },
          },
        ],
      });
      request = requestMock.create({
        method: 'post',
        path: DETECTION_ENGINE_ALERT_ASSIGNEES_URL,
        body: getSetAlertAssigneesRequestMock(['user-1'], [], ['alert-1']),
      });
      await server.inject(request, requestContextMock.convertContext(context));
      await new Promise((r) => setTimeout(r, 0));
      expect(mockEventBus.emitAlertAssigneesChanged).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ failedUpdates: 1 })
      );
    });

    test('does not emit when validation fails', async () => {
      request = requestMock.create({
        method: 'post',
        path: DETECTION_ENGINE_ALERT_ASSIGNEES_URL,
        body: getSetAlertAssigneesRequestMock(['user-1'], ['user-1'], ['alert-1']),
      });
      await server.inject(request, requestContextMock.convertContext(context));
      await new Promise((r) => setTimeout(r, 0));
      expect(mockEventBus.emitAlertAssigneesChanged).not.toHaveBeenCalled();
    });

    test('computes actual delta — only emits assignees that would change at least one document', async () => {
      // The event must not report 'existing-uid' as added because alert-1 already has it; only
      // 'new-uid' is genuinely absent and should appear in assigneesAdded.
      context.core.elasticsearch.client.asCurrentUser.search.mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _id: 'alert-1',
              _index: '.alerts-security.alerts-default-default',
              _source: { 'kibana.alert.workflow_assignee_ids': ['existing-uid'] },
            },
          ],
          total: { value: 1, relation: 'eq' },
          max_score: null,
        },
        took: 1,
        timed_out: false,
        _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      } as estypes.SearchResponse);
      request = requestMock.create({
        method: 'post',
        path: DETECTION_ENGINE_ALERT_ASSIGNEES_URL,
        body: getSetAlertAssigneesRequestMock(['existing-uid', 'new-uid'], [], ['alert-1']),
      });
      await server.inject(request, requestContextMock.convertContext(context));
      await new Promise((r) => setTimeout(r, 0));
      expect(mockEventBus.emitAlertAssigneesChanged).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ assigneesAdded: ['new-uid'], assigneesRemoved: [] })
      );
    });

    test('emits when the only changed assignee is beyond the operation cap', async () => {
      // The change predicate must use the full request arrays, not the capped ones. If the first
      // MAX_ASSIGNEES_PER_OPERATION assignees are already on the alert (all no-ops) but an assignee
      // beyond the cap is genuinely absent, the trigger must still fire. Without this, the trigger
      // is suppressed even though the mutation ran.
      const existingUids = Array.from(
        { length: MAX_ASSIGNEES_PER_OPERATION },
        (_, i) => `uid-${i}`
      );
      const overCapUid = `uid-${MAX_ASSIGNEES_PER_OPERATION}`;
      context.core.elasticsearch.client.asCurrentUser.search.mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _id: 'alert-1',
              _index: '.alerts-security.alerts-default-default',
              _source: { 'kibana.alert.workflow_assignee_ids': existingUids },
            },
          ],
          total: { value: 1, relation: 'eq' },
          max_score: null,
        },
        took: 1,
        timed_out: false,
        _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      } as estypes.SearchResponse);
      request = requestMock.create({
        method: 'post',
        path: DETECTION_ENGINE_ALERT_ASSIGNEES_URL,
        body: getSetAlertAssigneesRequestMock([...existingUids, overCapUid], [], ['alert-1']),
      });
      await server.inject(request, requestContextMock.convertContext(context));
      await new Promise((r) => setTimeout(r, 0));
      expect(mockEventBus.emitAlertAssigneesChanged).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          alertIds: ['alert-1'],
          assigneesAdded: [],
          truncated: true,
        })
      );
    });

    test('emits when the only changed assignee is over-length — fires trigger with empty payload and truncated=true', async () => {
      // Raw request arrays drive change detection so an over-length UID that would genuinely change
      // a document still triggers the event; the length filter applies only to the
      // schema-restrained payload, leaving assigneesAdded empty and truncated=true.
      const overLengthUid = 'x'.repeat(MAX_ASSIGNEE_UID_LENGTH + 1);
      // Default beforeEach mock: alert-1 has [] — does not have overLengthUid → would change.
      request = requestMock.create({
        method: 'post',
        path: DETECTION_ENGINE_ALERT_ASSIGNEES_URL,
        body: getSetAlertAssigneesRequestMock([overLengthUid], [], ['alert-1']),
      });
      await server.inject(request, requestContextMock.convertContext(context));
      await new Promise((r) => setTimeout(r, 0));
      expect(mockEventBus.emitAlertAssigneesChanged).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          alertIds: ['alert-1'],
          assigneesAdded: [],
          assigneesRemoved: [],
          truncated: true,
        })
      );
    });

    describe('when selecting alerts by query', () => {
      const postQuery = () =>
        requestMock.create({
          method: 'post',
          path: DETECTION_ENGINE_ALERT_ASSIGNEES_URL,
          body: getQueryRequestBody({ assignees: { add: ['user-1'], remove: [] } }),
        });

      test('emits the alerts the query matched and changed', async () => {
        await server.inject(postQuery(), requestContextMock.convertContext(context));
        await new Promise((r) => setTimeout(r, 0));

        expect(context.core.elasticsearch.client.asCurrentUser.search).toHaveBeenCalledWith(
          expect.objectContaining({
            query: expect.objectContaining({
              bool: expect.objectContaining({ filter: openAlertsQuery }),
            }),
          })
        );
        expect(mockEventBus.emitAlertAssigneesChanged).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({
            alertIds: ['alert-1'],
            assigneesAdded: ['user-1'],
            assigneesRemoved: [],
            truncated: false,
          })
        );
      });

      test('reads the same runtime fields in the prefetch as in the update', async () => {
        // The update also uses the mappings. If only one request uses them, the search and
        // the update match different alerts. The event then reports an alert that did not change.
        const withRuntimeMappings = requestMock.create({
          method: 'post',
          path: DETECTION_ENGINE_ALERT_ASSIGNEES_URL,
          body: getQueryRequestBody({
            assignees: { add: ['user-1'], remove: [] },
            runtime_mappings: { 'threat.score': { type: 'long' } },
          }),
        });

        await server.inject(withRuntimeMappings, requestContextMock.convertContext(context));
        await new Promise((r) => setTimeout(r, 0));

        expect(context.core.elasticsearch.client.asCurrentUser.search).toHaveBeenCalledWith(
          expect.objectContaining({ runtime_mappings: { 'threat.score': { type: 'long' } } })
        );
      });

      test('marks the event truncated when more alerts match than the trigger cap', async () => {
        // The prefetch reads at most MAX_ALERTS_PER_TRIGGER alerts, but the update changes them
        // all. Consumers must know the id list is partial.
        context.core.elasticsearch.client.asCurrentUser.search.mockResolvedValueOnce({
          hits: {
            hits: [
              {
                _id: 'alert-1',
                _index: '.alerts-security.alerts-default-default',
                _source: { 'kibana.alert.workflow_assignee_ids': [] },
              },
            ],
            total: { value: MAX_ALERTS_PER_TRIGGER + 1, relation: 'eq' },
            max_score: null,
          },
          took: 1,
          timed_out: false,
          _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
        } as estypes.SearchResponse);

        await server.inject(postQuery(), requestContextMock.convertContext(context));
        await new Promise((r) => setTimeout(r, 0));

        expect(mockEventBus.emitAlertAssigneesChanged).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ alertIds: ['alert-1'], truncated: true })
        );
      });

      test('does not emit when every matched alert hit a version conflict', async () => {
        // `conflicts: proceed` answers with a success even when it wrote nothing, so the prefetch
        // list would name alerts that keep their assignees.
        context.core.elasticsearch.client.asCurrentUser.updateByQuery.mockResponse({
          ...getSuccessfulSignalUpdateResponse(),
          updated: 0,
          version_conflicts: 1,
        });

        const response = await server.inject(
          postQuery(),
          requestContextMock.convertContext(context)
        );
        await new Promise((r) => setTimeout(r, 0));

        expect(response.status).toEqual(200);
        expect(mockEventBus.emitAlertAssigneesChanged).not.toHaveBeenCalled();
      });

      test('still updates but does not emit when the prefetch fails', async () => {
        context.core.elasticsearch.client.asCurrentUser.search.mockRejectedValueOnce(
          new Error('ES unavailable')
        );

        const response = await server.inject(
          postQuery(),
          requestContextMock.convertContext(context)
        );
        await new Promise((r) => setTimeout(r, 0));

        expect(response.status).toEqual(200);
        expect(mockEventBus.emitAlertAssigneesChanged).not.toHaveBeenCalled();
      });
    });

    test('does not emit when the update wrote nothing on the ids path', async () => {
      // The `ids` path takes the Elasticsearch default, `conflicts: abort`, so a conflict stops
      // the update. The prefetch list must not become an event.
      context.core.elasticsearch.client.asCurrentUser.updateByQuery.mockResponse({
        ...getSuccessfulSignalUpdateResponse(),
        updated: 0,
        version_conflicts: 1,
      });
      request = requestMock.create({
        method: 'post',
        path: DETECTION_ENGINE_ALERT_ASSIGNEES_URL,
        body: getSetAlertAssigneesRequestMock(['user-1'], [], ['alert-1']),
      });

      await server.inject(request, requestContextMock.convertContext(context));
      await new Promise((r) => setTimeout(r, 0));

      expect(mockEventBus.emitAlertAssigneesChanged).not.toHaveBeenCalled();
    });

    test('does not emit when the prefetch fails', async () => {
      // If fetchAllAlertIdIndexWithSource throws, the actual delta is unknown. Emitting the capped
      // request arrays as assigneesAdded/assigneesRemoved would publish intent as observed fact,
      // violating the fact-style payload contract. Suppress instead.
      context.core.elasticsearch.client.asCurrentUser.search.mockRejectedValueOnce(
        new Error('ES unavailable')
      );
      request = requestMock.create({
        method: 'post',
        path: DETECTION_ENGINE_ALERT_ASSIGNEES_URL,
        body: getSetAlertAssigneesRequestMock(['new-assignee'], [], ['alert-1']),
      });
      await server.inject(request, requestContextMock.convertContext(context));
      await new Promise((r) => setTimeout(r, 0));
      expect(mockEventBus.emitAlertAssigneesChanged).not.toHaveBeenCalled();
    });
  });
});
