/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { ChatCompletionTokenCount } from '@kbn/inference-common';
import type { NightshiftSource } from '@kbn/nightshift-shared';
import type { KnowledgeIndicatorVisualization } from '@kbn/significant-events-schema';
import { v5 as uuidv5 } from 'uuid';
import { executeKIVisualizationGenerationAgent } from './identify_ki_visualizations_via_agent';

/** Namespace of visualization KI ids, so they never collide with ids derived for other KIs. */
const VISUALIZATION_ID_NAMESPACE = 'f2b6a1c4-3d8e-4b7a-9c51-6e0d2a7f8b93';

/**
 * The id of a source's chart: the same title on the same source keeps its id across runs, so a
 * re-run replaces the chart in place instead of deleting it and adding a new one.
 */
export const computeVisualizationId = (sourceId: string, title: string): string =>
  uuidv5(`${sourceId}:${title.trim().toLowerCase()}`, VISUALIZATION_ID_NAMESPACE);

/**
 * Chooses a source's charts with the KI visualization generation agent and gives each an id. It
 * stores nothing: the caller persists the result with `replaceSourceVisualizations`.
 */
export async function generateKIVisualizations(
  params: { source: NightshiftSource; connectorId?: string; runId: string },
  deps: {
    agentBuilder: AgentBuilderPluginStart;
    resolveModel: (requestedId?: string) => Promise<string>;
    request: KibanaRequest;
    logger: Logger;
    signal: AbortSignal;
  }
): Promise<{
  visualizations: KnowledgeIndicatorVisualization[];
  tokensUsed: ChatCompletionTokenCount;
  connectorId: string;
}> {
  const { source, connectorId: requestedConnectorId, runId } = params;
  const { agentBuilder, resolveModel, request, logger, signal } = deps;

  const connectorId = await resolveModel(requestedConnectorId);
  logger.debug(`Using connector ${connectorId} for visualization generation`);

  const { visualizations, tokensUsed } = await executeKIVisualizationGenerationAgent({
    agentBuilder,
    request,
    connectorId,
    interactionId: runId,
    source,
    signal,
    logger: logger.get('significant_events_visualizations_generation'),
  });

  // Two charts with the same title would share an id: keep the first.
  const byId = new Map<string, KnowledgeIndicatorVisualization>();
  for (const visualization of visualizations) {
    const id = computeVisualizationId(source.id, visualization.title);
    if (!byId.has(id)) {
      byId.set(id, { ...visualization, id });
    }
  }

  return { visualizations: [...byId.values()], tokensUsed, connectorId };
}
