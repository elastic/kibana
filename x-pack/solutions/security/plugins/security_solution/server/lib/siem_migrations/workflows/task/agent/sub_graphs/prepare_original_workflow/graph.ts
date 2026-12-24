/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { END, START, StateGraph } from '@langchain/langgraph';
import type { GetResolveSubWorkflowsParams } from './helpers/resolve_sub_workflows';
import { getPrepareTranslationNode } from './nodes/prepare_translation/prepare_translation';
import { getResolveSubWorkflowsNode } from './nodes/resolve_sub_workflows/resolve_sub_workflows';
import { prepareOriginalWorkflowState } from './state';
import type { PrepareOriginalWorkflowState } from '../../types';

/** Unsupported actions skip the sub-workflow lookup: the original workflow is untranslatable either way. */
const supportRouter = (state: PrepareOriginalWorkflowState) =>
  state.unsupported_reasons.length > 0 ? 'unsupported' : 'supported';

export const getPrepareOriginalWorkflowGraph = (params: GetResolveSubWorkflowsParams) => {
  const graph = new StateGraph(prepareOriginalWorkflowState)
    .addNode('prepareTranslation', getPrepareTranslationNode())
    .addNode('resolveSubWorkflows', getResolveSubWorkflowsNode(params))
    .addEdge(START, 'prepareTranslation')
    .addConditionalEdges('prepareTranslation', supportRouter, {
      supported: 'resolveSubWorkflows',
      unsupported: END,
    })
    .addEdge('resolveSubWorkflows', END)
    .compile();
  graph.name = 'Prepare Original Workflow Graph';
  return graph;
};
