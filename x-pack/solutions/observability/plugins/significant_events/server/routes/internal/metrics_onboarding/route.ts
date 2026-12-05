/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { z, lazySchema } from '@kbn/zod/v4';
import { resolveNightshiftModelForRequest } from '@kbn/nightshift-ai';
import { MAX_ID_LENGTH } from '@kbn/significant-events-schema';
import { NIGHTSHIFT_API_PRIVILEGES } from '@kbn/nightshift-shared';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { ESQLSearchResponse } from '@kbn/es-types';
import { createServerRoute } from '../../create_server_route';
import { assertSignificantEventsAccess } from '../../utils/assert_significant_events_access';
import { getRequestAbortSignal } from '../../utils/get_request_abort_signal';
import { installMetricsOnboardingAgent } from '../../../agent_builder/agents/metrics_onboarding';
import { createSignificantEventsAvailability } from '../../../agent_builder/tools/significant_events_availability';
import { runMetricsOnboardingAgent } from '../../../lib/significant_events/metrics/onboarding_agent/run_metrics_onboarding_agent';
import { DEFAULT_METRICS_ONBOARDING_BUDGET } from '../../../lib/significant_events/metrics/onboarding_agent/run_budget';
import { describeKnownDefinitions } from '../../../lib/significant_events/metrics/onboarding_agent/known_knowledge';
import type {
  EvidenceRow,
  FieldCapsEntry,
} from '../../../lib/significant_events/metrics/field_facts/gather_field_evidence';
import { gatherFieldEvidence } from '../../../lib/significant_events/metrics/field_facts/gather_field_evidence';
import { describeField } from '../../../lib/significant_events/metrics/field_facts/describe_field';
import { loadCatalog } from '../../../lib/significant_events/metrics/catalog/load_catalog';
import { buildBindings } from '../../../lib/significant_events/metrics/bindings/build_bindings';
import { runPreviews } from '../../../lib/significant_events/metrics/definitions/run_previews';
import { storeDefinitions } from '../../../lib/significant_events/metrics/definitions/store';
import { pinEsqlToTime } from '../../../lib/significant_events/metrics/onboarding_agent/time_pin';

const POC_CODE_VERSION = 'poc-round3';

const esqlRunner =
  (esClient: ElasticsearchClient, signal: AbortSignal, onQuery: () => void) =>
  async (query: string): Promise<EvidenceRow[]> => {
    onQuery();
    const response = (await esClient.esql.query({ query }, { signal })) as ESQLSearchResponse;
    return response.values.map((values) =>
      response.columns.reduce<EvidenceRow>((row, { name }, i) => {
        row[name] = values[i] as EvidenceRow[string];
        return row;
      }, {})
    );
  };

const fieldCapsReader =
  (esClient: ElasticsearchClient, signal: AbortSignal) => async (target: string) => {
    const caps = await esClient.fieldCaps({ index: target, fields: '*' }, { signal });
    return caps.fields as Record<string, Record<string, FieldCapsEntry>>;
  };

const isoTime = () => z.iso.datetime({ offset: true });

// POC: dry run of the metrics onboarding agent. Returns proposals; writes nothing.
const exploreMetricsRoute = createServerRoute({
  endpoint: 'POST /internal/nightshift/sources/{sourceId}/metrics/_explore',
  options: {
    access: 'internal',
    summary: 'Propose metrics worth watching for a source (dry run)',
    timeout: { idleSocket: 1_800_000 },
  },
  security: {
    authz: {
      requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.read],
    },
  },
  params: lazySchema(() =>
    z.object({
      path: z.object({ sourceId: z.string().max(MAX_ID_LENGTH) }),
      body: z
        .object({
          connectorId: z.string().max(MAX_ID_LENGTH).optional(),
          maxToolCalls: z.number().int().min(1).max(100).optional(),
          maxQuerySeconds: z.number().int().min(10).max(600).optional(),
          maxProposals: z.number().int().min(1).max(40).optional(),
          log_source_ids: z
            .array(z.string().max(MAX_ID_LENGTH))
            .max(20)
            .optional()
            .describe('The only sources whose log KIs the agent may read. None when unset.'),
          as_of: isoTime()
            .optional()
            .describe('Pins every onboarding read to the past as of this time'),
          mode: z
            .enum(['both', 'agent_only', 'generic_tools'])
            .optional()
            .describe(
              'both: catalog bindings by code plus agent definitions; agent_only: the agent alone; generic_tools: generic tools only'
            ),
        })
        .optional(),
    })
  ),
  handler: async ({ params, request, getScopedClients, server, logger }) => {
    const scopedClients = await getScopedClients({ request });
    const { sourcesClient, licensing } = scopedClients;

    await assertSignificantEventsAccess({ server, licensing });
    await sourcesClient.assertReadable(params.path.sourceId);
    if (!server.agentBuilder) {
      throw Boom.notImplemented('Agent Builder is not available');
    }

    const body = params.body ?? {};
    const routeLogger = logger.get('metrics_onboarding', params.path.sourceId);
    const [connectorId, { source }] = await Promise.all([
      resolveNightshiftModelForRequest({
        request,
        inference: server.inference,
        savedObjects: server.core.savedObjects,
        uiSettings: server.core.uiSettings,
        step: 'kiExtraction',
        requestedId: body.connectorId,
      }),
      sourcesClient.get(params.path.sourceId),
    ]);
    await installMetricsOnboardingAgent({
      agentBuilder: server.agentBuilder,
      spaceId: request.spaceId,
      availability: createSignificantEventsAvailability({ server, logger: routeLogger }),
    });

    const result = await runMetricsOnboardingAgent({
      agentBuilder: server.agentBuilder,
      request,
      connectorId,
      source: { id: source.id, title: source.title },
      logSourceIds: body.log_source_ids ?? [],
      asOf: body.as_of,
      mode: body.mode,
      limits: {
        maxToolCalls: body.maxToolCalls ?? DEFAULT_METRICS_ONBOARDING_BUDGET.maxToolCalls,
        maxQueryMs:
          (body.maxQuerySeconds ?? DEFAULT_METRICS_ONBOARDING_BUDGET.maxQueryMs / 1000) * 1000,
        maxProposals: body.maxProposals ?? DEFAULT_METRICS_ONBOARDING_BUDGET.maxProposals,
      },
      signal: getRequestAbortSignal(request),
    });
    // Baseline for evaluation: what the deterministic definitions find, computed apart from the agent.
    const { definitions } = await describeKnownDefinitions({
      esClient: body.as_of
        ? pinEsqlToTime(scopedClients.streamDataEsClient, body.as_of)
        : scopedClients.streamDataEsClient,
      source: { id: source.id, esql: source.esql },
      signal: getRequestAbortSignal(request),
    });
    return {
      source_id: source.id,
      connector_id: connectorId,
      ...result,
      known_definitions: definitions.map(({ signal, entity_type: entityType, fields }) => ({
        signal,
        entity_type: entityType,
        fields: fields.map(({ field }) => field),
      })),
    };
  },
});

// POC: part B field facts for one index and an absolute window. Reads only; writes nothing.
const fieldFactsRoute = createServerRoute({
  endpoint: 'POST /internal/nightshift/metrics/_field_facts',
  options: {
    access: 'internal',
    summary: 'Describe every metric field of an index (POC, dry run)',
    timeout: { idleSocket: 1_800_000 },
  },
  security: {
    authz: {
      requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.read],
    },
  },
  params: lazySchema(() =>
    z.object({
      body: z.object({
        index: z.string().min(1).max(1024),
        from: isoTime(),
        to: isoTime(),
        as_of: isoTime().optional(),
        sample_minutes: z.number().int().min(5).max(1440).optional(),
      }),
    })
  ),
  handler: async ({ params, request, getScopedClients, server }) => {
    const { licensing, streamDataEsClient: esClient } = await getScopedClients({ request });
    await assertSignificantEventsAccess({ server, licensing });
    const signal = getRequestAbortSignal(request);
    const { index, from, to, as_of: asOf, sample_minutes: sampleMinutes } = params.body;
    const startedAt = Date.now();
    let queries = 0;
    const evidence = await gatherFieldEvidence({
      index,
      window: { from, to },
      asOf,
      sampleMinutes,
      runEsql: esqlRunner(esClient, signal, () => {
        queries += 1;
      }),
      readFieldCaps: fieldCapsReader(esClient, signal),
    });
    return {
      index,
      window: { from, to, as_of: asOf ?? to },
      queries,
      took_ms: Date.now() - startedAt,
      fields: evidence.map((item) => describeField(item)),
    };
  },
});

// POC: part C bindings for one index and window, previewed, optionally stored on a source.
const bindingsRoute = createServerRoute({
  endpoint: 'POST /internal/nightshift/metrics/_bindings',
  options: {
    access: 'internal',
    summary: 'Bind catalog signals to an index and optionally store them (POC)',
    timeout: { idleSocket: 1_800_000 },
  },
  security: {
    authz: {
      requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.read],
    },
  },
  params: lazySchema(() =>
    z.object({
      body: z.object({
        index: z.string().min(1).max(1024),
        from: isoTime(),
        to: isoTime(),
        as_of: isoTime().optional(),
        preview_minutes: z.number().int().min(5).max(1440).optional(),
        store_source_id: z.string().max(MAX_ID_LENGTH).optional(),
      }),
    })
  ),
  handler: async ({ params, request, getScopedClients, server }) => {
    const scopedClients = await getScopedClients({ request });
    const { licensing, streamDataEsClient: esClient, sourcesClient } = scopedClients;
    await assertSignificantEventsAccess({ server, licensing });
    const signal = getRequestAbortSignal(request);
    const { index, from, to, as_of: asOf, preview_minutes: previewMinutes } = params.body;
    const startedAt = Date.now();
    let queries = 0;
    const runEsql = esqlRunner(esClient, signal, () => {
      queries += 1;
    });
    const evidence = await gatherFieldEvidence({
      index,
      window: { from, to },
      asOf,
      runEsql,
      readFieldCaps: fieldCapsReader(esClient, signal),
    });
    const facts = evidence.map((item) => describeField(item));
    const { definitions, skipped } = buildBindings(loadCatalog(), facts, {
      code_version: POC_CODE_VERSION,
      at: new Date().toISOString(),
    });
    const outcomes = await runPreviews({
      definitions,
      index,
      to,
      minutes: previewMinutes,
      runEsql,
    });
    const passing = outcomes
      .map(({ definition }) => definition)
      .filter(({ preview_record: record }) => record?.passed);
    let stored;
    if (params.body.store_source_id) {
      const { source } = await sourcesClient.get(params.body.store_source_id);
      const kiClient = await scopedClients.getKnowledgeIndicatorClient(source);
      stored = await storeDefinitions({
        kiClient,
        sourceId: source.id,
        origin: 'catalog',
        definitions: passing,
      });
    }
    return {
      index,
      window: { from, to, as_of: asOf ?? to },
      queries,
      took_ms: Date.now() - startedAt,
      fields: facts.length,
      bound: definitions.length,
      passing: passing.length,
      stored,
      definitions: outcomes.map(({ definition, error }) => ({
        ...definition,
        ...(error ? { preview_error: error } : {}),
      })),
      skipped,
    };
  },
});

export const internalMetricsOnboardingRoutes = {
  ...bindingsRoute,
  ...exploreMetricsRoute,
  ...fieldFactsRoute,
};
