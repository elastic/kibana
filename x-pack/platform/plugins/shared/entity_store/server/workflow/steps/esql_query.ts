/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { ExecutionError } from '@kbn/workflows/server';
import { euid, getBuiltInEntityDefinition } from '../../../common/euid_helpers';
import {
  esqlQueryInputSchema,
  esqlQueryStepCommonDefinition,
  type esqlQueryOutputSchema,
} from '../../../common/workflow/steps/esql_query';

type EsqlQueryInput = z.infer<typeof esqlQueryInputSchema>;
type EsqlQueryOutput = z.infer<typeof esqlQueryOutputSchema>;
/** What Elasticsearch returns: the output without the query, which the step adds. */
type EsqlQueryResponse = Pick<EsqlQueryOutput, 'columns' | 'values'> & Record<string, unknown>;

/** The entity id evaluation reads fields that an index may not map; they are read as null. */
const ESQL_PREAMBLE = 'SET unmapped_fields="nullify";';

/** Kibana's default request timeout is shorter than these queries can take. */
const ESQL_REQUEST_TIMEOUT_MS = 60_000;

type EntityIdInput = EsqlQueryInput['entity_ids'][number];

/** How one entity id is read from a document: the documents that carry it, and its evaluation. */
interface EntityIdDerivation {
  documentFilter?: string;
  evaluation: string;
}

/**
 * The ids of a document that describes a user of its host: `user:<user.name>@<host.id>@local` and
 * `host:<host.id>`. The filter of the user covers the host, whose id reads the same `host.id`.
 */
const getHostScopedDerivation = ({
  entity_type: entityType,
  column,
}: EntityIdInput): EntityIdDerivation | undefined => {
  if (entityType === 'user') {
    const { evalAssignment, presenceGate } = euid.experimental.getHostScopedUserEuidEsql();
    return { documentFilter: presenceGate, evaluation: `${column} = ${evalAssignment}` };
  }
  if (entityType === 'host') {
    return { evaluation: `${column} = CONCAT("host:", TO_STRING(\`host.id\`))` };
  }
  return undefined;
};

const getDerivation = (entityId: EntityIdInput, hostScopedUsers: boolean): EntityIdDerivation => {
  const hostScoped = hostScopedUsers ? getHostScopedDerivation(entityId) : undefined;
  if (hostScoped) {
    return hostScoped;
  }
  const definition = getBuiltInEntityDefinition(entityId.entity_type);
  return {
    documentFilter: euid.esql.getEuidDocumentsContainsIdFilter(definition),
    evaluation: euid.esql.getEuidEvaluation(definition, entityId.column, { withTypeId: true }),
  };
};

/** Builds the query: `source`, then the entity ids of each document, then `commands`. */
export const buildEntityIdsEsqlQuery = ({
  source,
  entity_ids: entityIds,
  host_scoped_users: hostScopedUsers = false,
  commands,
}: Pick<EsqlQueryInput, 'source' | 'entity_ids' | 'host_scoped_users' | 'commands'>): string => {
  const derivations = entityIds.map((entityId) => ({
    ...entityId,
    ...getDerivation(entityId, hostScopedUsers),
  }));
  const documentFilters = derivations.flatMap(
    ({ filter_documents: filterDocuments, documentFilter }) =>
      filterDocuments !== false && documentFilter ? [`(${documentFilter})`] : []
  );

  const lines = [ESQL_PREAMBLE, source.trim()];
  if (documentFilters.length > 0) {
    lines.push(`| WHERE ${documentFilters.join('\n    AND ')}`);
  }
  for (const { column, expand, evaluation } of derivations) {
    lines.push(`| EVAL ${evaluation}`);
    if (expand) {
      lines.push(`| MV_EXPAND ${column}`);
    }
    // Not `IS NOT NULL`, which ES|QL evaluates to false for a CONCAT over nested CASE arms.
    lines.push(`| WHERE COALESCE(${column}, "") != ""`);
  }
  lines.push(commands.trim());

  return lines.join('\n');
};

export const getEsqlQueryStepDefinition = () =>
  createServerStepDefinition({
    ...esqlQueryStepCommonDefinition,
    handler: async (context) => {
      // The column names become part of the query, so the input is checked before it is built.
      const parsed = esqlQueryInputSchema.safeParse(context.input);
      if (!parsed.success) {
        throw new ExecutionError({
          type: 'ValidationError',
          message: `The input of the query is not valid: ${z.prettifyError(parsed.error)}`,
          retryable: false,
        });
      }
      const { filter, params } = parsed.data;
      const query = buildEntityIdsEsqlQuery(parsed.data);

      const response = await context.contextManager
        .getScopedEsClient()
        .transport.request<EsqlQueryResponse>(
          {
            method: 'POST',
            path: '/_query',
            body: { query, ...(filter ? { filter } : {}), ...(params ? { params } : {}) },
          },
          { signal: context.abortSignal, requestTimeout: ESQL_REQUEST_TIMEOUT_MS }
        );

      return { output: { ...response, query } };
    },
  });
