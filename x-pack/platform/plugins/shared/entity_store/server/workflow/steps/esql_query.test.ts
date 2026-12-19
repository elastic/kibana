/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StepHandlerContext } from '@kbn/workflows-extensions/server';
import { euid, getBuiltInEntityDefinition } from '../../../common/euid_helpers';
import { esqlQueryInputSchema } from '../../../common/workflow/steps/esql_query';
import { buildEntityIdsEsqlQuery, getEsqlQueryStepDefinition } from './esql_query';

const userDefinition = getBuiltInEntityDefinition('user');
const hostDefinition = getBuiltInEntityDefinition('host');

const SOURCE = `FROM logs-jamf_pro.events-default
| WHERE event.action == "UserLogin"`;
const COMMANDS = `| STATS communicates_with = VALUES(targetEntityId) BY actorUserId
| LIMIT 3500`;

const validInput = {
  source: SOURCE,
  entity_ids: [
    { entity_type: 'user', column: 'actorUserId' },
    { entity_type: 'host', column: 'targetEntityId', expand: true },
  ],
  commands: COMMANDS,
};

const createMockContext = (
  input: Record<string, unknown>,
  abortSignal: AbortSignal = new AbortController().signal
) => {
  const request = jest.fn();
  const context = {
    input,
    config: {},
    rawInput: input,
    contextManager: {
      getScopedEsClient: jest.fn().mockReturnValue({ transport: { request } }),
    },
    logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
    abortSignal,
    stepId: 'query_targets',
    stepType: 'entityStore.esqlQuery',
  } as unknown as StepHandlerContext<unknown, unknown>;

  return { context, request };
};

describe('buildEntityIdsEsqlQuery', () => {
  it('derives each entity id as the Entity Store does, between the source and the commands', () => {
    const query = buildEntityIdsEsqlQuery(esqlQueryInputSchema.parse(validInput));

    expect(query).toBe(`SET unmapped_fields="nullify";
${SOURCE}
| WHERE (${euid.esql.getEuidDocumentsContainsIdFilter(userDefinition)})
    AND (${euid.esql.getEuidDocumentsContainsIdFilter(hostDefinition)})
| EVAL ${euid.esql.getEuidEvaluation(userDefinition, 'actorUserId', { withTypeId: true })}
| WHERE COALESCE(actorUserId, "") != ""
| EVAL ${euid.esql.getEuidEvaluation(hostDefinition, 'targetEntityId', { withTypeId: true })}
| MV_EXPAND targetEntityId
| WHERE COALESCE(targetEntityId, "") != ""
${COMMANDS}`);
  });

  it('reads every document for an entity id that does not filter them', () => {
    const query = buildEntityIdsEsqlQuery(
      esqlQueryInputSchema.parse({
        ...validInput,
        entity_ids: [{ entity_type: 'user', column: 'targetEntityId', filter_documents: false }],
      })
    );

    expect(query).toBe(`SET unmapped_fields="nullify";
${SOURCE}
| EVAL ${euid.esql.getEuidEvaluation(userDefinition, 'targetEntityId', { withTypeId: true })}
| WHERE COALESCE(targetEntityId, "") != ""
${COMMANDS}`);
  });

  it('derives the ids of a user of its host from the user name and the host id alone', () => {
    const { evalAssignment, presenceGate } = euid.experimental.getHostScopedUserEuidEsql();
    const query = buildEntityIdsEsqlQuery(
      esqlQueryInputSchema.parse({ ...validInput, host_scoped_users: true })
    );

    expect(query).toBe(`SET unmapped_fields="nullify";
${SOURCE}
| WHERE (${presenceGate})
| EVAL actorUserId = ${evalAssignment}
| WHERE COALESCE(actorUserId, "") != ""
| EVAL targetEntityId = CONCAT("host:", TO_STRING(\`host.id\`))
| MV_EXPAND targetEntityId
| WHERE COALESCE(targetEntityId, "") != ""
${COMMANDS}`);
  });

  it('derives the id of any other entity of a host scoped document as the Entity Store does', () => {
    const serviceDefinition = getBuiltInEntityDefinition('service');
    const query = buildEntityIdsEsqlQuery(
      esqlQueryInputSchema.parse({
        ...validInput,
        host_scoped_users: true,
        entity_ids: [{ entity_type: 'service', column: 'targetEntityId' }],
      })
    );

    expect(query).toBe(`SET unmapped_fields="nullify";
${SOURCE}
| WHERE (${euid.esql.getEuidDocumentsContainsIdFilter(serviceDefinition)})
| EVAL ${euid.esql.getEuidEvaluation(serviceDefinition, 'targetEntityId', { withTypeId: true })}
| WHERE COALESCE(targetEntityId, "") != ""
${COMMANDS}`);
  });

  it('ignores the whitespace around the source and the commands', () => {
    const query = buildEntityIdsEsqlQuery(
      esqlQueryInputSchema.parse({
        ...validInput,
        source: `\n${SOURCE}\n`,
        commands: `${COMMANDS}\n`,
      })
    );

    expect(query).toBe(buildEntityIdsEsqlQuery(esqlQueryInputSchema.parse(validInput)));
  });
});

describe('esqlQueryStepDefinition', () => {
  const stepDefinition = getEsqlQueryStepDefinition();
  const response = {
    took: 12,
    is_partial: false,
    columns: [
      { name: 'actorUserId', type: 'keyword' },
      { name: 'communicates_with', type: 'keyword' },
    ],
    values: [['user:alice@okta', ['host:a', 'host:b']]],
  };

  it('runs the query as the identity the workflow runs as and returns its response', async () => {
    const { context, request } = createMockContext(validInput);
    request.mockResolvedValue(response);

    const result = await stepDefinition.handler(context);

    expect(request).toHaveBeenCalledWith(
      {
        method: 'POST',
        path: '/_query',
        body: { query: buildEntityIdsEsqlQuery(esqlQueryInputSchema.parse(validInput)) },
      },
      { signal: context.abortSignal, requestTimeout: 60_000 }
    );
    expect(result.output).toMatchObject(response);
  });

  it('passes the filter and the parameters on to the query', async () => {
    const filter = { bool: { filter: [{ terms: { 'user.name': ['alice'] } }] } };
    const params = ['alice@example.com', 42];
    const { context, request } = createMockContext({ ...validInput, filter, params });
    request.mockResolvedValue(response);

    await stepDefinition.handler(context);

    expect(request.mock.calls[0][0].body).toEqual({
      query: buildEntityIdsEsqlQuery(esqlQueryInputSchema.parse(validInput)),
      filter,
      params,
    });
  });

  it('returns the query it ran next to the response', async () => {
    const { context, request } = createMockContext(validInput);
    request.mockResolvedValue(response);

    const result = await stepDefinition.handler(context);

    expect(result.output).toEqual({
      ...response,
      query: buildEntityIdsEsqlQuery(esqlQueryInputSchema.parse(validInput)),
    });
  });

  it('fails without querying when a column is not a plain name', async () => {
    const { context, request } = createMockContext({
      ...validInput,
      entity_ids: [{ entity_type: 'user', column: 'id | DROP actorUserId' }],
    });

    await expect(stepDefinition.handler(context)).rejects.toMatchObject({
      type: 'ValidationError',
      retryable: false,
    });
    expect(request).not.toHaveBeenCalled();
  });

  it('fails when the query fails', async () => {
    const { context, request } = createMockContext(validInput);
    request.mockRejectedValue(new Error('verification_exception'));

    await expect(stepDefinition.handler(context)).rejects.toThrow('verification_exception');
  });

  describe('input schema', () => {
    it('accepts a source, entity ids and commands', () => {
      expect(esqlQueryInputSchema.safeParse(validInput).success).toBe(true);
    });

    it('rejects an entity type the Entity Store does not define', () => {
      const result = esqlQueryInputSchema.safeParse({
        ...validInput,
        entity_ids: [{ entity_type: 'device', column: 'targetEntityId' }],
      });
      expect(result.success).toBe(false);
    });

    it('rejects a query that derives no entity id', () => {
      const result = esqlQueryInputSchema.safeParse({ ...validInput, entity_ids: [] });
      expect(result.success).toBe(false);
    });

    it('rejects a query without commands, which would return every column', () => {
      const result = esqlQueryInputSchema.safeParse({ ...validInput, commands: '' });
      expect(result.success).toBe(false);
    });
  });
});
