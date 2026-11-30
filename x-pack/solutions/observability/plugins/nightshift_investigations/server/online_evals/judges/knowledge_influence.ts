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
import { withIdentifierRule } from './with_identifier_rule';

/** The names the system prompts give each 0-3 level, in grade order. */
const INFLUENCE_LEVELS = ['none', 'incidental', 'supporting', 'decisive'] as const;
const MISSED_INFLUENCE_LEVELS = ['none', 'minor', 'significant', 'critical'] as const;

/** Generous bound on judge text; explanations are capped separately before persisting. */
const MAX_JUDGE_TEXT_LENGTH = 100_000;

const knowledgeInfluenceOutputSchema = lazySchema(() =>
  z.object({
    items_used: z.array(z.string().max(512)).max(1_000),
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
  description: `Return how the ${noun} influenced the answer and how much more they could have.`,
  schema: {
    type: 'object',
    properties: {
      items_used: {
        type: 'array',
        items: { type: 'string' },
        description: `Ids of the ${noun} the answer relies on, named or paraphrased, or that steered the queries it rests on. Use only the listed ids.`,
      },
      influence: {
        type: 'number',
        description: `Integer 0-3: how much the ${noun} actually shaped the investigation and answer.`,
      },
      influence_reasoning: {
        type: 'string',
        description: `One or two sentences: how the ${noun} shaped the investigation, or that they did not.`,
      },
      missed_influence: {
        type: 'number',
        description: `Integer 0-3: how much useful content of the ${noun} the investigation and answer left unused or contradicted.`,
      },
      missed_influence_reasoning: {
        type: 'string',
        description: `One or two sentences: what the ${noun} offered that could have been used.`,
      },
    },
    required: [
      'items_used',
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
    referenced: string;
    referencedRatio: string;
    influence: string;
    missedInfluence: string;
  };
  notApplicableReason: string;
}

/**
 * A reference-free judge of how the items of one knowledge store (Wiki pages, Semantic Memories or
 * Decision Trees) that an investigation opened shaped it, and how much more they could have.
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

      const items = collectKnowledgeReads(round)[kind];
      if (items.length === 0) {
        return { scores: [], notApplicable: { reason: notApplicableReason } };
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
              `The agent opened these ${noun}. Their text is in the tool results above:\n${items
                .map(({ id }) => `- ${id}`)
                .join('\n')}`,
              `Score how these ${noun} influenced the investigation by calling ${toolName}.`,
            ]
              .filter((part): part is string => part !== undefined)
              .join('\n\n'),
          },
        ],
        tool,
        outputSchema: knowledgeInfluenceOutputSchema,
      });

      // The judge may echo ids it was not given; count only items that were opened.
      const openedIds = new Set(items.map(({ id }) => id));
      const usedIds = [...new Set(output.items_used)].filter((id) => openedIds.has(id));
      const count = `${usedIds.length}/${items.length} ${
        items.length === 1 ? unit.singular : unit.plural
      }`;

      return {
        scores: [
          {
            name: scoreNames.referenced,
            score: usedIds.length,
            label: count,
            explanation: `Number of the ${unit.plural} opened that the answer relies on`,
            metadata: { item_ids: usedIds, items_opened: items.length },
          },
          {
            name: scoreNames.referencedRatio,
            score: Math.round((usedIds.length / items.length) * 1000) / 1000,
            label: count,
            explanation: `Share of the ${unit.plural} opened that the answer relies on`,
            metadata: { item_ids: usedIds, items_opened: items.length },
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
