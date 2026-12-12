/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { badData } from '@hapi/boom';
import { v4 as uuidv4 } from 'uuid';
import type { ChatCompletionTokenCount } from '@kbn/inference-common';
import {
  MAX_ID_LENGTH,
  knowledgeIndicatorVisualizationSchema,
  type KnowledgeIndicatorVisualization,
} from '@kbn/significant-events-schema';
import { NIGHTSHIFT_API_PRIVILEGES } from '@kbn/nightshift-shared';
import { resolveNightshiftModelForRequest } from '@kbn/nightshift-ai';
import { generateKIVisualizations } from '../../../../lib/significant_events/ki_visualizations_generation_service';
import { KIVisualizationGenerationAgentError } from '../../../../lib/significant_events/identify_ki_visualizations_via_agent';
import { installKIVisualizationGenerationAgent } from '../../../../agent_builder/agents/ki_visualization_generation';
import { createSignificantEventsAvailability } from '../../../../agent_builder/tools/significant_events_availability';
import { createServerRoute } from '../../../create_server_route';
import { assertSignificantEventsAccess } from '../../../utils/assert_significant_events_access';
import { assertNotPaused } from '../../../utils/assert_not_paused';
import { assertSourceEnabled } from '../../../utils/assert_source_enabled';
import { getRequestAbortSignal } from '../../../utils/get_request_abort_signal';

/** The generator proposes at most 12; the cap only bounds the request. */
const MAX_PERSISTED_VISUALIZATIONS = 50;

const generateVisualizationsRoute = createServerRoute({
  endpoint: 'POST /internal/streams/{sourceId}/visualizations/_generate',
  params: lazySchema(() =>
    z.object({
      path: z.object({
        sourceId: z.string().max(MAX_ID_LENGTH).describe('The source id'),
      }),
      body: z
        .object({
          connectorId: z
            .string()
            .max(MAX_ID_LENGTH)
            .optional()
            .describe(
              'Optional chat model connector or inference endpoint ID. When omitted the Nightshift default is used.'
            ),
          runId: z.string().trim().min(1).max(MAX_ID_LENGTH).optional(),
        })
        .nullish(),
    })
  ),
  options: {
    access: 'internal',
    summary: 'Generate visualization knowledge indicators',
    description:
      'Runs the KI visualization generation agent once for the given source. Stores nothing.',
    timeout: { idleSocket: 600_000 },
  },
  security: {
    authz: {
      requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.manage],
    },
  },
  handler: async ({
    params,
    request,
    getScopedClients,
    server,
    maintenanceService,
    logger,
  }): Promise<{
    visualizations: KnowledgeIndicatorVisualization[];
    tokensUsed: ChatCompletionTokenCount;
    connectorId: string;
  }> => {
    const scopedClients = await getScopedClients({ request });
    const { sourcesClient, licensing } = scopedClients;

    await assertSignificantEventsAccess({ server, licensing });
    await assertNotPaused({ maintenanceService, request });

    if (!server.agentBuilder) {
      throw new Error('Agent Builder is required to generate visualization knowledge indicators');
    }

    // Startup installs the agent in the default space only; install it where the run happens.
    await installKIVisualizationGenerationAgent({
      agentBuilder: server.agentBuilder,
      spaceId: request.spaceId,
      availability: createSignificantEventsAvailability({ server, logger }),
    });

    const { connectorId, runId } = params.body ?? {};
    const { source } = await sourcesClient.get(params.path.sourceId);
    const generationLogger = logger.get('significant_events_visualizations_generation');

    return generateKIVisualizations(
      { source, connectorId, runId: runId?.trim() || uuidv4() },
      {
        agentBuilder: server.agentBuilder,
        resolveModel: (requestedId) =>
          resolveNightshiftModelForRequest({
            request,
            inference: server.inference,
            savedObjects: server.core.savedObjects,
            uiSettings: server.core.uiSettings,
            step: 'kiVisualizationGeneration',
            requestedId,
          }),
        request,
        logger: generationLogger,
        signal: getRequestAbortSignal(request),
      }
    ).catch((error: unknown) => {
      if (error instanceof KIVisualizationGenerationAgentError) {
        generationLogger.debug(error.message);
        throw badData(error.message);
      }
      throw error;
    });
  },
});

const persistVisualizationsRoute = createServerRoute({
  endpoint: 'POST /internal/streams/{sourceId}/visualizations/_persist',
  params: lazySchema(() =>
    z.object({
      path: z.object({
        sourceId: z.string().max(MAX_ID_LENGTH).describe('The source id'),
      }),
      body: z.object({
        visualizations: z
          .array(knowledgeIndicatorVisualizationSchema)
          .max(MAX_PERSISTED_VISUALIZATIONS),
      }),
    })
  ),
  options: {
    access: 'internal',
    summary: 'Persist generated visualization knowledge indicators',
    description:
      "Makes the given charts the source's whole set of visualization KIs: writes each one, with the default KI expiry, and deletes stored ones left out.",
  },
  security: {
    authz: {
      requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.manage],
    },
  },
  handler: async ({
    params,
    request,
    getScopedClients,
    server,
    maintenanceService,
  }): Promise<{ applied: number; skipped: number }> => {
    const scopedClients = await getScopedClients({ request });
    const { sourcesClient, licensing } = scopedClients;

    await assertSignificantEventsAccess({ server, licensing });
    await assertNotPaused({ maintenanceService, request });

    const [{ source }, kiClient] = await Promise.all([
      sourcesClient.get(params.path.sourceId),
      scopedClients.getKnowledgeIndicatorClient(),
    ]);
    // A stale run must not add knowledge back to a source that was switched off meanwhile.
    assertSourceEnabled(source);

    const expiresAt = kiClient.getDefaultExpiresAt();
    return kiClient.replaceSourceVisualizations(
      source.id,
      params.body.visualizations.map((visualization) => ({
        ...visualization,
        expires_at: expiresAt,
      }))
    );
  },
});

const listVisualizationsRoute = createServerRoute({
  endpoint: 'GET /internal/streams/{sourceId}/visualizations',
  options: {
    access: 'internal',
    summary: 'List visualization knowledge indicators of a source',
    description: 'Fetches the live (not deleted, not expired) visualization KIs of a source.',
  },
  security: {
    authz: {
      requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.read],
    },
  },
  params: lazySchema(() =>
    z.object({
      path: z.object({ sourceId: z.string().max(MAX_ID_LENGTH) }),
    })
  ),
  handler: async ({
    params,
    request,
    getScopedClients,
    server,
  }): Promise<{ visualizations: KnowledgeIndicatorVisualization[]; total: number }> => {
    const scopedClients = await getScopedClients({ request });
    const { licensing, sourcesClient } = scopedClients;

    await assertSignificantEventsAccess({ server, licensing });
    // The reader below runs as the internal user, so check the caller's own data access first.
    await sourcesClient.assertReadable(params.path.sourceId);

    const kiClient = await scopedClients.getKnowledgeIndicatorClient();
    const links = await kiClient.getVisualizationLinks([params.path.sourceId]);
    return { visualizations: links.map(({ visualization }) => visualization), total: links.length };
  },
});

export const internalKIVisualizationsRoutes = {
  ...listVisualizationsRoute,
  ...generateVisualizationsRoute,
  ...persistVisualizationsRoute,
};
