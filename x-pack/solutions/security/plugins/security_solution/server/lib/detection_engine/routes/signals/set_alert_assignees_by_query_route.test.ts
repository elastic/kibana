/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors, type estypes } from '@elastic/elasticsearch';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import { DETECTION_ENGINE_ALERT_ASSIGNEES_URL } from '../../../../../common/constants';
import { requestContextMock, serverMock, requestMock } from '../__mocks__';
import type { SecuritySolutionRequestHandlerContextMock } from '../__mocks__/request_context';
import { getSuccessfulSignalUpdateResponse } from '../__mocks__/request_responses';
import { setAlertAssigneesRoute } from './set_alert_assignees_route';
import type { SecuritySolutionEventBus } from '../../../../events/event_bus';
import { MAX_ALERTS_PER_TRIGGER } from '../../../../../common/workflows/triggers';
import {
  ALERT_SELECTION_OVER_LIMIT_ERROR_CODE,
  MAX_ALERTS_PER_QUERY_REQUEST,
  MAX_ASSIGNEES_PER_REQUEST,
} from '../../../../../common/api/detection_engine';
import { MAX_RUNTIME_FIELDS_PER_REQUEST } from './alert_query_runtime_mappings';

const openAlertsQuery = {
  bool: { filter: [{ term: { 'kibana.alert.workflow_status': 'open' } }] },
};

// Elasticsearch answers an update that has failures with the status of the failure, so the
// client throws. The body has the result of the update.
const getUpdateWithFailuresError = (
  updated: number,
  failedId: string
): { body: estypes.UpdateByQueryResponse; error: errors.ResponseError } => {
  const body: estypes.UpdateByQueryResponse = {
    ...getSuccessfulSignalUpdateResponse(),
    total: updated + 1,
    updated,
    failures: [
      {
        index: '.internal.alerts-security.alerts-default-000002',
        id: failedId,
        status: 403,
        cause: { type: 'cluster_block_exception', reason: 'index blocked' },
      },
    ],
  };
  return {
    body,
    error: new errors.ResponseError(
      elasticsearchClientMock.createApiResponse({ statusCode: 403, body })
    ),
  };
};

const getSearchResponse = (hits: estypes.SearchHit[], total: number): estypes.SearchResponse => ({
  hits: { hits, total: { value: total, relation: 'eq' }, max_score: null },
  took: 1,
  timed_out: false,
  _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
});

// The answer to the search that counts the alerts a query matches.
const getMatchCountResponse = (total: number): estypes.SearchResponse =>
  getSearchResponse([], total);

// The answer to the prefetch. `alert-1` has no assignees, so a new assignee changes it.
const getPrefetchResponse = (total = 1): estypes.SearchResponse =>
  getSearchResponse(
    [
      {
        _id: 'alert-1',
        _index: '.alerts-security.alerts-default-default',
        _source: { 'kibana.alert.workflow_assignee_ids': [] },
      },
    ],
    total
  );

// A `query` request sends two searches: the count for the selection limit, which reads no hits,
// and the prefetch for the event. The mock answers each search by its request, so a test does
// not depend on the order of the two.
const mockSearches = (
  context: SecuritySolutionRequestHandlerContextMock,
  {
    count = getMatchCountResponse(1),
    prefetch = getPrefetchResponse(),
  }: { count?: estypes.SearchResponse; prefetch?: estypes.SearchResponse | Error } = {}
) => {
  context.core.elasticsearch.client.asCurrentUser.search.mockImplementation(async (params) => {
    if (params?.size === 0) {
      return count;
    }
    if (prefetch instanceof Error) {
      throw prefetch;
    }
    return prefetch;
  });
};

const userIds = (count: number): string[] =>
  Array.from({ length: count }, (_unused, index) => `user-${index}`);

const getQueryRequestBody = (overrides: Record<string, unknown> = {}) => ({
  assignees: { add: ['assignee-id-1'], remove: [] },
  query: openAlertsQuery,
  ...overrides,
});

describe('setAlertAssigneesRoute with a query', () => {
  let server: ReturnType<typeof serverMock.create>;
  let context: SecuritySolutionRequestHandlerContextMock;

  beforeEach(() => {
    jest.clearAllMocks();
    server = serverMock.create();
    ({ context } = requestContextMock.createTools());
    setAlertAssigneesRoute(server.router);
    context.core.elasticsearch.client.asCurrentUser.updateByQuery.mockResponse(
      getSuccessfulSignalUpdateResponse()
    );
  });

  afterEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
  });

  describe('selecting alerts by query', () => {
    const postQuery = (body: Record<string, unknown>) =>
      requestMock.create({ method: 'post', path: DETECTION_ENGINE_ALERT_ASSIGNEES_URL, body });

    beforeEach(() => {
      context.core.elasticsearch.client.asCurrentUser.search.mockResolvedValue(
        getMatchCountResponse(1)
      );
    });

    test('returns 400 with an error code and updates nothing when the query matches more alerts than the limit', async () => {
      // One request updates all the matched alerts. The UI reads the code to tell the analyst
      // to make the selection smaller, so the code is a part of the contract.
      context.core.elasticsearch.client.asCurrentUser.search.mockResolvedValue(
        getMatchCountResponse(MAX_ALERTS_PER_QUERY_REQUEST + 1)
      );

      const response = await server.inject(
        postQuery(getQueryRequestBody()),
        requestContextMock.convertContext(context)
      );

      expect(response.status).toEqual(400);
      expect(response.body).toEqual({
        message: `The query matches more than ${MAX_ALERTS_PER_QUERY_REQUEST} alerts. Make the selection smaller.`,
        attributes: {
          code: ALERT_SELECTION_OVER_LIMIT_ERROR_CODE,
          limit: MAX_ALERTS_PER_QUERY_REQUEST,
        },
      });
      expect(context.core.elasticsearch.client.asCurrentUser.updateByQuery).not.toHaveBeenCalled();
    });

    test('updates the alerts when the query matches exactly the limit', async () => {
      context.core.elasticsearch.client.asCurrentUser.search.mockResolvedValue(
        getMatchCountResponse(MAX_ALERTS_PER_QUERY_REQUEST)
      );

      const response = await server.inject(
        postQuery(getQueryRequestBody()),
        requestContextMock.convertContext(context)
      );

      expect(response.status).toEqual(200);
      expect(context.core.elasticsearch.client.asCurrentUser.updateByQuery).toHaveBeenCalled();
    });

    test('counts the alerts with the same filter and runtime fields as the update', async () => {
      // If the count and the update read different fields, they match different alerts. The
      // limit then lets a selection through that it must reject.
      await server.inject(
        postQuery(getQueryRequestBody({ runtime_mappings: { 'threat.score': { type: 'long' } } })),
        requestContextMock.convertContext(context)
      );

      const { updateByQuery, search } = context.core.elasticsearch.client.asCurrentUser;
      const selection = {
        query: { bool: { filter: openAlertsQuery } },
        runtime_mappings: { 'threat.score': { type: 'long' } },
      };
      expect(search).toHaveBeenCalledWith(expect.objectContaining({ ...selection, size: 0 }));
      expect(updateByQuery).toHaveBeenCalledWith(expect.objectContaining(selection));
    });

    test('returns the Elasticsearch error when the count fails', async () => {
      context.core.elasticsearch.client.asCurrentUser.search.mockRejectedValue(
        new Error('Test error')
      );

      const response = await server.inject(
        postQuery(getQueryRequestBody()),
        requestContextMock.convertContext(context)
      );

      expect(response.body).toEqual({ message: 'Test error', status_code: 500 });
      expect(context.core.elasticsearch.client.asCurrentUser.updateByQuery).not.toHaveBeenCalled();
    });

    test('returns an error when the count of the matched alerts is not complete', async () => {
      // A search with a failed shard counts fewer alerts than the update changes, so a
      // selection over the limit can pass.
      context.core.elasticsearch.client.asCurrentUser.search.mockResolvedValue({
        ...getMatchCountResponse(1),
        _shards: { total: 2, successful: 1, skipped: 0, failed: 1 },
      });

      const response = await server.inject(
        postQuery(getQueryRequestBody()),
        requestContextMock.convertContext(context)
      );

      expect(response.status).toEqual(500);
      expect(context.core.elasticsearch.client.asCurrentUser.updateByQuery).not.toHaveBeenCalled();
    });

    test('reports the updated count and each failed alert of a partial failure', async () => {
      // The caller must see the alerts that did change and the alerts that did not. An error
      // status alone tells the analyst that nothing changed, which is not true.
      const { body, error } = getUpdateWithFailuresError(2, 'alert-3');
      context.core.elasticsearch.client.asCurrentUser.updateByQuery.mockRejectedValue(error);

      const response = await server.inject(
        postQuery(getQueryRequestBody()),
        requestContextMock.convertContext(context)
      );

      expect(response.status).toEqual(200);
      expect(response.body).toEqual({
        ...body,
        affected_count: 2,
        errors: [{ id: 'alert-3', status_code: 403, message: 'index blocked' }],
      });
    });

    test('leaves a search failure out of the list of failed alerts', async () => {
      // Elasticsearch also reports a failed shard in `failures`. That entry has no `id` and no
      // `cause`, so the route must not read it as a failed alert.
      const { body } = getUpdateWithFailuresError(2, 'alert-3');
      const searchFailure = { index: 'alerts', shard: 0, node: 'node-1', status: 500 };
      const bodyWithSearchFailure = {
        ...body,
        failures: [...(body.failures ?? []), searchFailure],
      };
      context.core.elasticsearch.client.asCurrentUser.updateByQuery.mockRejectedValue(
        new errors.ResponseError(
          elasticsearchClientMock.createApiResponse({
            statusCode: 500,
            body: bodyWithSearchFailure,
          })
        )
      );

      const response = await server.inject(
        postQuery(getQueryRequestBody()),
        requestContextMock.convertContext(context)
      );

      expect(response.status).toEqual(200);
      expect(response.body.errors).toEqual([
        { id: 'alert-3', status_code: 403, message: 'index blocked' },
      ]);
      expect(response.body.failures).toEqual(bodyWithSearchFailure.failures);
    });

    test('returns the Elasticsearch error when the update changed no alert', async () => {
      // A success status is correct only when a part of the alerts did change.
      const { error } = getUpdateWithFailuresError(0, 'alert-3');
      context.core.elasticsearch.client.asCurrentUser.updateByQuery.mockRejectedValue(error);

      const response = await server.inject(
        postQuery(getQueryRequestBody()),
        requestContextMock.convertContext(context)
      );

      expect(response.status).toEqual(403);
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

  describe('workflow trigger emission', () => {
    let mockEventBus: { emitAlertAssigneesChanged: jest.Mock };

    beforeEach(() => {
      server = serverMock.create();
      mockEventBus = { emitAlertAssigneesChanged: jest.fn() };
      setAlertAssigneesRoute(server.router, mockEventBus as unknown as SecuritySolutionEventBus);
      mockSearches(context);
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

      test('reports the version conflicts of a partial update', async () => {
        // The query path sends `conflicts: proceed`, so Elasticsearch skips an alert whose
        // version changed and still answers with a success. The list of IDs is then not
        // correct, and the count is the only signal of this for a workflow.
        context.core.elasticsearch.client.asCurrentUser.updateByQuery.mockResponse({
          ...getSuccessfulSignalUpdateResponse(),
          updated: 1,
          version_conflicts: 2,
        });

        await server.inject(postQuery(), requestContextMock.convertContext(context));
        await new Promise((r) => setTimeout(r, 0));

        expect(mockEventBus.emitAlertAssigneesChanged).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ versionConflicts: 2 })
        );
      });

      test('sends no event for a partial update', async () => {
        // The prefetch names the alerts and the assignees that change when all the alerts are
        // updated. For a part of them, the event states a change that possibly did not occur:
        // `alert-1` is updated here, but the list of added assignees also comes from `alert-2`.
        const { error } = getUpdateWithFailuresError(1, 'alert-2');
        context.core.elasticsearch.client.asCurrentUser.updateByQuery.mockRejectedValue(error);

        const response = await server.inject(
          postQuery(),
          requestContextMock.convertContext(context)
        );
        await new Promise((r) => setTimeout(r, 0));

        expect(response.status).toEqual(200);
        expect(mockEventBus.emitAlertAssigneesChanged).not.toHaveBeenCalled();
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

      test('does not emit when the query matches more alerts than the limit', async () => {
        mockSearches(context, { count: getMatchCountResponse(MAX_ALERTS_PER_QUERY_REQUEST + 1) });

        await server.inject(postQuery(), requestContextMock.convertContext(context));
        await new Promise((r) => setTimeout(r, 0));

        expect(mockEventBus.emitAlertAssigneesChanged).not.toHaveBeenCalled();
      });

      test('marks the event truncated when more alerts match than the trigger cap', async () => {
        // The prefetch reads at most MAX_ALERTS_PER_TRIGGER alerts, but the update changes them
        // all. Consumers must know the id list is partial. The selection limit prevents this,
        // unless more alerts match between the count and the prefetch.
        mockSearches(context, { prefetch: getPrefetchResponse(MAX_ALERTS_PER_TRIGGER + 1) });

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
        mockSearches(context, { prefetch: new Error('ES unavailable') });

        const response = await server.inject(
          postQuery(),
          requestContextMock.convertContext(context)
        );
        await new Promise((r) => setTimeout(r, 0));

        expect(response.status).toEqual(200);
        expect(mockEventBus.emitAlertAssigneesChanged).not.toHaveBeenCalled();
      });
    });
  });
});
