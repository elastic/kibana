/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, Logger } from '@kbn/core/server';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import { MessageRole } from '@kbn/inference-common';
import {
  NIGHTSHIFT_DETECTIONS_LEARNING_USAGE_ID,
  NIGHTSHIFT_USAGE_PARENT_ID,
  NIGHTSHIFT_USAGE_PRODUCT_FEATURE,
  NIGHTSHIFT_USAGE_PRODUCT_SOLUTION,
} from '@kbn/nightshift-shared';
import { resolveNightshiftModelForRequest } from '@kbn/nightshift-ai';
import { isConversationNotFoundError } from '@kbn/agent-builder-common';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import {
  TRANSCRIPT_CHAR_BUDGET,
  loadInvestigationTranscriptStepCommonDefinition,
} from '../../common/workflows/steps/load_investigation_transcript';
import {
  investigationRoundTranscriptSource,
  prepareInvestigationTranscript,
} from '../lib/detections_learning/compact_investigation_transcript';

/**
 * Agent Builder emits the round event before it saves the round. Wait briefly, then fail
 * rather than compacting some other round.
 */
const ROUND_READ_RETRY_DELAYS_MS = [1_000, 2_000] as const;

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const BRIEF_SYSTEM = `You compact one completed investigation round into a brief for an agent that writes detection queries.
Include what broke, the evidence, the queries that mattered with their ES|QL copied verbatim, the entities involved, and what a future rule would have to match.
Drop repeated tool output and file contents. Do not invent events. Stay under 80000 characters.`;

export const loadInvestigationTranscriptStepDefinition = ({
  getAgentBuilder,
  getInference,
  getSavedObjects,
  getUiSettings,
  logger,
}: {
  getAgentBuilder: () => AgentBuilderPluginStart | undefined;
  getInference: () => InferenceServerStart | undefined;
  getSavedObjects: () => CoreStart['savedObjects'] | undefined;
  getUiSettings: () => CoreStart['uiSettings'] | undefined;
  logger: Logger;
}) =>
  createServerStepDefinition({
    ...loadInvestigationTranscriptStepCommonDefinition,
    handler: async (context) => {
      const agentBuilder = getAgentBuilder();
      if (!agentBuilder) {
        throw new Error('Agent Builder is required to load an investigation transcript');
      }
      const request = context.contextManager.getFakeRequest();
      const investigationId = context.input.investigation_id;
      const roundId = context.input.round_id;
      const readConversation = async () => {
        try {
          return await (
            await agentBuilder.conversations.getScopedClient({ request })
          ).get(investigationId);
        } catch (error) {
          if (isConversationNotFoundError(error)) {
            throw new Error(`Investigation conversation "${investigationId}" was not found`);
          }
          throw error;
        }
      };

      let conversation = await readConversation();
      let source = investigationRoundTranscriptSource(conversation, roundId);
      for (const delay of ROUND_READ_RETRY_DELAYS_MS) {
        if (source) {
          break;
        }
        await sleep(delay);
        conversation = await readConversation();
        source = investigationRoundTranscriptSource(conversation, roundId);
      }
      if (!source) {
        throw new Error(
          `Investigation "${investigationId}" has no round "${roundId}" to learn from`
        );
      }

      const prepared = await prepareInvestigationTranscript({
        conversation: source,
        budget: TRANSCRIPT_CHAR_BUDGET,
        writeBrief: async (structuralTranscript) => {
          const inference = getInference();
          const savedObjects = getSavedObjects();
          const uiSettings = getUiSettings();
          if (!inference || !savedObjects || !uiSettings) {
            throw new Error('Inference is required to compact an investigation transcript');
          }
          const connectorId = await resolveNightshiftModelForRequest({
            request,
            inference,
            savedObjects,
            uiSettings,
            step: 'investigation',
          });
          logger.debug(
            `Compacting investigation "${investigationId}" (${structuralTranscript.length} chars) with ${connectorId}`
          );
          const response = await inference.getClient({ request }).chatComplete({
            connectorId,
            system: BRIEF_SYSTEM,
            messages: [{ role: MessageRole.User, content: structuralTranscript }],
            metadata: {
              connectorTelemetry: {
                pluginId: NIGHTSHIFT_DETECTIONS_LEARNING_USAGE_ID,
                aggregateBy: NIGHTSHIFT_USAGE_PARENT_ID,
                productSolution: NIGHTSHIFT_USAGE_PRODUCT_SOLUTION,
                productFeature: NIGHTSHIFT_USAGE_PRODUCT_FEATURE,
              },
            },
          });
          return response.content;
        },
      });

      return { output: prepared };
    },
  });
