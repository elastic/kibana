/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MessageRole, type ToolSchema } from '@kbn/inference-common';
import type { RegisteredEvaluatorDefinition } from '@kbn/evals-plugin/server';
import { z, lazySchema } from '@kbn/zod/v4';
import { renderTraceMessages, roundEvidenceSchema } from './render_round';
import { capExplanation, gradeSchema, gradeToScore, runConversationJudge } from './run_judge';
import { collectKnowledgeReads, type KnowledgeKind } from './knowledge_reads';
import { reusedIdentifiers } from './knowledge_reuse';
import { withIdentifierRule } from './with_identifier_rule';

/** The names the system prompts give each 0-3 level, in grade order. */
const INFLUENCE_LEVELS = ['none', 'navigation', 'steering', 'decisive'] as const;
const MISSED_INFLUENCE_LEVELS = ['none', 'minor', 'significant', 'critical'] as const;

/** Generous bound on judge text; explanations are capped separately before persisting. */
const MAX_JUDGE_TEXT_LENGTH = 100_000;
const MAX_HINTED_IDENTIFIERS = 8;

const knowledgeInfluenceOutputSchema = lazySchema(() =>
  z.object({
    items_steered: z.array(z.string().max(512)).max(1_000),
    influence: gradeSchema,
    influence_reasoning: z.string().max(MAX_JUDGE_TEXT_LENGTH),
    missed_influence: gradeSchema,
    missed_influence_reasoning: z.string().max(MAX_JUDGE_TEXT_LENGTH),
  })
);

const buildTool = (
  toolName: string,
  noun: string
): { name: string; description: string; schema: ToolSchema } => ({
  name: toolName,
  description: `Return whether the ${noun} changed what the investigation checked or concluded, and what relevant content it left unused.`,
  schema: {
    type: 'object',
    properties: {
      items_steered: {
        type: 'array',
        items: { type: 'string' },
        description: `Ids of the ${noun} that changed a check the agent ran, a hypothesis it pursued or dropped, or its conclusion. Items that only said where to look are not steering. Use only the listed ids.`,
      },
      influence: {
        type: 'number',
        description: `Integer 0-3: how much the ${noun} changed what the investigation checked or concluded.`,
      },
      influence_reasoning: {
        type: 'string',
        description: `One or two sentences. For a grade of 2 or 3, start with the tool call or answer claim that depends on the ${noun}.`,
      },
      missed_influence: {
        type: 'number',
        description: `Integer 0-3: how consequential a specific relevant check or fact in the ${noun} was that the agent did not use. 0 when you cannot name one.`,
      },
      missed_influence_reasoning: {
        type: 'string',
        description: `One or two sentences naming the specific check or fact the ${noun} offered that the agent skipped, or that none applied.`,
      },
    },
    required: [
      'items_steered',
      'influence',
      'influence_reasoning',
      'missed_influence',
      'missed_influence_reasoning',
    ],
  },
});

export interface KnowledgeInfluenceConfig {
  kind: KnowledgeKind;
  /** Evaluator name, such as `nightshift_wiki_page_influence`. */
  name: string;
  description: string;
  systemPromptText: string;
  /** What the judge calls the items in tool and prompt text, such as `Wiki pages`. */
  noun: string;
  /** Singular and plural of what the scores count, such as `page` and `pages`. */
  unit: { singular: string; plural: string };
  toolName: string;
  scoreNames: {
    steered: string;
    steeredRatio: string;
    influence: string;
    missedInfluence: string;
  };
  notApplicableReason: string;
}

/**
 * A reference-free judge of whether the items of one knowledge store (Wiki pages, Semantic
 * Memories or Decision Trees) that an investigation opened changed what it did. An item that
 * introduced nothing the investigation used later is scored 0 without asking the model; the others
 * are graded by the model on whether they steered the investigation or only said where to look.
 */
export const createKnowledgeInfluenceJudge = ({
  kind,
  name,
  description,
  systemPromptText,
  noun,
  unit,
  toolName,
  scoreNames,
  notApplicableReason,
}: KnowledgeInfluenceConfig): RegisteredEvaluatorDefinition => {
  const system = withIdentifierRule(systemPromptText);
  const tool = buildTool(toolName, noun);

  return {
    name,
    version: '1.0.0',
    kind: 'llm',
    direction: 'maximize',
    description,
    evidenceSchema: roundEvidenceSchema,
    async evaluate({ round, inferenceClient }) {
      if (!inferenceClient) {
        throw new Error(`Inference client is required for the ${name} judge`);
      }

      const opened = collectKnowledgeReads(round)[kind];
      if (opened.length === 0) {
        return { scores: [], notApplicable: { reason: notApplicableReason } };
      }

      const reused = opened
        .map((item) => ({ item, identifiers: reusedIdentifiers(round, item) }))
        .filter(({ identifiers }) => identifiers.length > 0);
      const countLabel = (count: number): string =>
        `${count}/${opened.length} ${opened.length === 1 ? unit.singular : unit.plural}`;

      if (reused.length === 0) {
        const metadata = { item_ids: [], items_opened: opened.length };
        return {
          scores: [
            {
              name: scoreNames.steered,
              score: 0,
              label: countLabel(0),
              explanation: `Number of the ${unit.plural} opened that changed what the investigation did`,
              metadata,
            },
            {
              name: scoreNames.steeredRatio,
              score: 0,
              label: countLabel(0),
              explanation: `Share of the ${unit.plural} opened that changed what the investigation did`,
              metadata,
            },
            {
              name: scoreNames.influence,
              score: 0,
              label: `${INFLUENCE_LEVELS[0]} (0/3)`,
              explanation: `Opened, but nothing the ${noun} introduced shows up in a later tool call or in the answer.`,
            },
          ],
        };
      }

      const { messages, omittedToolCalls } = renderTraceMessages(round);
      const output = await runConversationJudge({
        inferenceClient,
        system,
        messages: [
          ...messages,
          {
            role: MessageRole.User,
            content: [
              'The conversation above is the investigation to evaluate.',
              omittedToolCalls > 0
                ? `${omittedToolCalls} tool calls from the middle of the investigation were left out to fit your context.`
                : undefined,
              `The agent opened these ${noun}. Their text is in the tool results above. A code check found that these words from each one, which were not in the task or earlier in the investigation, appear again in a later tool call or in the answer. That is necessary for steering but not enough: an item that only said where to look is reused too.\n${reused
                .map(
                  ({ item, identifiers }) =>
                    `- ${item.id}: ${identifiers.slice(0, MAX_HINTED_IDENTIFIERS).join(', ')}`
                )
                .join('\n')}`,
              `Score whether these ${noun} changed what the investigation did by calling ${toolName}.`,
            ]
              .filter((part): part is string => part !== undefined)
              .join('\n\n'),
          },
        ],
        tool,
        outputSchema: knowledgeInfluenceOutputSchema,
      });

      // The judge may echo ids it was not given; count only items it was asked about.
      const askedIds = new Set(reused.map(({ item }) => item.id));
      const steeredIds = [...new Set(output.items_steered)].filter((id) => askedIds.has(id));
      const metadata = { item_ids: steeredIds, items_opened: opened.length };

      return {
        scores: [
          {
            name: scoreNames.steered,
            score: steeredIds.length,
            label: countLabel(steeredIds.length),
            explanation: `Number of the ${unit.plural} opened that changed what the investigation did`,
            metadata,
          },
          {
            name: scoreNames.steeredRatio,
            score: Math.round((steeredIds.length / opened.length) * 1000) / 1000,
            label: countLabel(steeredIds.length),
            explanation: `Share of the ${unit.plural} opened that changed what the investigation did`,
            metadata,
          },
          {
            name: scoreNames.influence,
            score: gradeToScore(output.influence),
            label: `${INFLUENCE_LEVELS[output.influence]} (${output.influence}/3)`,
            explanation: capExplanation(output.influence_reasoning),
          },
          {
            name: scoreNames.missedInfluence,
            score: gradeToScore(output.missed_influence),
            label: `${MISSED_INFLUENCE_LEVELS[output.missed_influence]} (${
              output.missed_influence
            }/3)`,
            explanation: capExplanation(output.missed_influence_reasoning),
            direction: 'minimize',
          },
        ],
      };
    },
  };
};
