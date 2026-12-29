/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { END, START, StateGraph } from '@langchain/langgraph';
import type { ScopedModel } from '@kbn/agent-builder-server';
import { createGenerateWorkflowGraph } from '@kbn/agent-builder-workflow-gen';
import { migrateWorkflowState } from './state';
import { RETRY_POLICY } from './constants';
import type { MigrateWorkflowGraphParams, MigrateWorkflowState } from './types';
import { getPrepareOriginalWorkflowGraph } from './sub_graphs/prepare_original_workflow';
import { getGenerateWorkflowNode } from './nodes/generate_workflow/generate_workflow';
import { getReportFidelityNode } from './nodes/report_fidelity/report_fidelity';
import { getTranslationResultNode } from './nodes/translation_result/translation_result';

const supportRouter = (state: MigrateWorkflowState) =>
  state.unsupported_reasons.length > 0 ? 'unsupported' : 'supported';

export const getWorkflowMigrationAgent = ({
  model,
  workflowsApi,
  dataClient,
  migrationId,
  request,
  spaceId,
  logger,
}: MigrateWorkflowGraphParams) => {
  const prepareOriginalWorkflowGraph = getPrepareOriginalWorkflowGraph({
    dataClient,
    migrationId,
    spaceId,
  });
  const generateWorkflowGraph = createGenerateWorkflowGraph({
    // The generator only uses chatModel; migrations do not need to create a full ScopedModel.
    model: { chatModel: model } as ScopedModel,
    api: workflowsApi,
    request,
    spaceId,
    logger,
  });
  const graph = new StateGraph(migrateWorkflowState)
    // Compiled subgraph as a node, like translationSubGraph (rules/task/agent/graph_v2.ts:80)
    .addNode('prepareOriginalWorkflow', prepareOriginalWorkflowGraph)
    .addNode('generateWorkflow', getGenerateWorkflowNode({ graph: generateWorkflowGraph }), {
      subgraphs: [generateWorkflowGraph],
    })
    .addNode('reportFidelity', getReportFidelityNode({ model }), {
      retryPolicy: RETRY_POLICY,
    })
    .addNode('translationResult', getTranslationResultNode())
    .addEdge(START, 'prepareOriginalWorkflow')
    .addConditionalEdges('prepareOriginalWorkflow', supportRouter, {
      supported: 'generateWorkflow',
      unsupported: 'translationResult',
    })
    .addEdge('generateWorkflow', 'reportFidelity')
    .addEdge('reportFidelity', 'translationResult')
    .addEdge('translationResult', END)
    .compile();
  graph.name = 'Workflow Migration Graph';
  return graph;
};
