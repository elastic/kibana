/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { Replacements } from '@kbn/elastic-assistant-common';
import type { AnonymizationFieldResponse } from '@kbn/elastic-assistant-common/impl/schemas';
import type { Document } from '@langchain/core/documents';
import type { BaseLLM } from '@langchain/core/language_models/llms';
import { END, START, StateGraph } from '@langchain/langgraph';

import {
  getGenerateNode,
  getGenerateOrEndEdge,
  getGenerateOrRefineOrEndEdge,
  getRefineNode,
  getRefineOrEndEdge,
  getRetrieveAnonymizedDocsOrGenerateEdge,
} from '../../../lib/langchain/output_chunking';
import { NodeType } from '../../../lib/langchain/constants';
import { withGraphNodeSpan } from '../../../lib/langchain/tracing/with_graph_node_span';
import { getCombinedAttackDiscoveryPrompt } from './prompts/get_combined_attack_discovery_prompt';
import { responseIsHallucinated } from './helpers/response_is_hallucinated';
import { getRetrieveAnonymizedAlertsNode } from './nodes/retriever';
import { getAttackDiscoveriesGenerationSchema } from './schemas';
import type { CombinedPrompts } from './prompts';
import type { AttackDiscoveryTemplateCompletion } from '../template_completion';
import { getDefaultGraphAnnotation } from './state';

export { getAnonymizedAlerts } from './nodes/retriever';

export interface GetDefaultAttackDiscoveryGraphParams {
  alertsIndexPattern?: string;
  anonymizationFields: AnonymizationFieldResponse[];
  end?: string;
  esClient: ElasticsearchClient;
  filter?: Record<string, unknown>;
  llm: BaseLLM;
  logger?: Logger;
  onNewReplacements?: (replacements: Replacements) => void;
  prompts: CombinedPrompts;
  replacements?: Replacements;
  size: number;
  start?: string;
  /** Applied to the retrieved alert documents before the graph uses them. */
  transformRetrievedDocuments?: (documents: Document[]) => Document[];
  /**
   * Set when the selected connector requires an EIS prompt template.
   * Generate and refine then send `{ template }` and skip the messages chain.
   */
  completeWithTemplate?: AttackDiscoveryTemplateCompletion;
}

export type DefaultAttackDiscoveryGraph = ReturnType<typeof getDefaultAttackDiscoveryGraph>;

/**
 * This function returns a compiled state graph that represents the default
 * Attack discovery graph.
 *
 * Refer to the following diagram for this graph:
 * x-pack/solutions/security/plugins/elastic_assistant/docs/img/default_attack_discovery_graph.png
 */
export const getDefaultAttackDiscoveryGraph = ({
  alertsIndexPattern,
  anonymizationFields,
  end,
  esClient,
  filter,
  llm,
  logger,
  onNewReplacements,
  prompts,
  replacements,
  size,
  start,
  completeWithTemplate,
  transformRetrievedDocuments,
}: GetDefaultAttackDiscoveryGraphParams) => {
  try {
    const graphState = getDefaultGraphAnnotation({ end, filter, prompts, start });

    // get nodes:
    const retrieveAnonymizedAlertsNode = getRetrieveAnonymizedAlertsNode({
      alertsIndexPattern,
      anonymizationFields,
      esClient,
      logger,
      onNewReplacements,
      replacements,
      size,
      transformDocuments: transformRetrievedDocuments,
    });

    const generationSchema = getAttackDiscoveriesGenerationSchema(prompts);

    const generateNode = getGenerateNode({
      llm,
      logger,
      getCombinedPromptFn: getCombinedAttackDiscoveryPrompt,
      generationSchema,
      responseIsHallucinated,
      completeWithTemplate,
    });

    const refineNode = getRefineNode({
      llm,
      logger,
      onRefusal: 'useUnrefined', // a refusal in refine must not discard the finished generate results
      generationSchema,
      responseIsHallucinated,
      completeWithTemplate,
    });

    // get edges:
    const generateOrEndEdge = getGenerateOrEndEdge(logger);

    const generatOrRefineOrEndEdge = getGenerateOrRefineOrEndEdge(logger);

    const refineOrEndEdge = getRefineOrEndEdge(logger);

    const retrieveAnonymizedAlertsOrGenerateEdge = getRetrieveAnonymizedDocsOrGenerateEdge(logger);

    // create the graph:
    const graph = new StateGraph(graphState)
      .addNode(
        NodeType.RETRIEVE_ANONYMIZED_DOCS_NODE,
        withGraphNodeSpan(NodeType.RETRIEVE_ANONYMIZED_DOCS_NODE, retrieveAnonymizedAlertsNode)
      )
      .addNode(NodeType.GENERATE_NODE, withGraphNodeSpan(NodeType.GENERATE_NODE, generateNode))
      .addNode(NodeType.REFINE_NODE, withGraphNodeSpan(NodeType.REFINE_NODE, refineNode))
      .addConditionalEdges(START, retrieveAnonymizedAlertsOrGenerateEdge, {
        generate: NodeType.GENERATE_NODE,
        retrieve_anonymized_docs: NodeType.RETRIEVE_ANONYMIZED_DOCS_NODE,
      })
      .addConditionalEdges(NodeType.RETRIEVE_ANONYMIZED_DOCS_NODE, generateOrEndEdge, {
        end: END,
        generate: NodeType.GENERATE_NODE,
      })
      .addConditionalEdges(NodeType.GENERATE_NODE, generatOrRefineOrEndEdge, {
        end: END,
        generate: NodeType.GENERATE_NODE,
        refine: NodeType.REFINE_NODE,
      })
      .addConditionalEdges(NodeType.REFINE_NODE, refineOrEndEdge, {
        end: END,
        refine: NodeType.REFINE_NODE,
      });

    // compile the graph:
    return graph.compile({ name: 'Attack discovery' });
  } catch (e) {
    throw new Error(`Unable to compile AttackDiscoveryGraph\n${e}`);
  }
};
