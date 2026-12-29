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
import type { KnowledgeEvidenceReader, KnowledgeKind } from './evidence_readers';
import { withIdentifierRule } from './with_identifier_rule';

/** The names the system prompts give each 0-3 level, in grade order. */
const INFLUENCE_LEVELS = ['none', 'navigation', 'steering', 'decisive'] as const;
const MISSED_INFLUENCE_LEVELS = ['none', 'minor', 'significant', 'critical'] as const;

/** Generous bound on judge text; explanations are capped separately before persisting. */
const MAX_JUDGE_TEXT_LENGTH = 100_000;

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
        description: `Workspace paths, as the agent used them, of the ${noun} that changed a check the agent ran, a hypothesis it pursued or dropped, or its conclusion. Items that only said where to look are not steering.`,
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
  version: string;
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
 * Memories or Decision Trees) that an investigation opened changed what it did. The model grades
 * every opened item on whether it steered the investigation or only said where to look.
 */
export const defineKnowledgeInfluenceJudge = ({
  kind,
  name,
  version,
  description,
  systemPromptText,
  noun,
  unit,
  toolName,
  scoreNames,
  notApplicableReason,
}: KnowledgeInfluenceConfig) => {
  const system = withIdentifierRule(systemPromptText);
  const tool = buildTool(toolName, noun);

  return ({ collectKnowledgeReads }: KnowledgeEvidenceReader): RegisteredEvaluatorDefinition => ({
    name,
    version,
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

      const countLabel = (count: number): string =>
        `${count}/${opened.length} ${opened.length === 1 ? unit.singular : unit.plural}`;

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
              `Score whether the ${noun} the agent opened changed what the investigation did by calling ${toolName}.`,
            ]
              .filter((part): part is string => part !== undefined)
              .join('\n\n'),
          },
        ],
        tool,
        outputSchema: knowledgeInfluenceOutputSchema,
      });

      // The judge names the items from the trace; the opened count only bounds the ratio.
      const steeredPaths = [
        ...new Set(output.items_steered.map((path) => path.trim()).filter(Boolean)),
      ].slice(0, opened.length);
      const metadata = { item_ids: steeredPaths, items_opened: opened.length };
      // Steering (2) and decisive (3) mean an item changed something, so they need a named item.
      const influence =
        steeredPaths.length === 0 ? Math.min(output.influence, 1) : output.influence;

      return {
        scores: [
          {
            name: scoreNames.steered,
            score: steeredPaths.length,
            label: countLabel(steeredPaths.length),
            explanation: `Number of the ${unit.plural} opened that changed what the investigation did`,
            metadata,
          },
          {
            name: scoreNames.steeredRatio,
            score: Math.round((steeredPaths.length / opened.length) * 1000) / 1000,
            label: countLabel(steeredPaths.length),
            explanation: `Share of the ${unit.plural} opened that changed what the investigation did`,
            metadata,
          },
          {
            name: scoreNames.influence,
            score: gradeToScore(influence),
            label: `${INFLUENCE_LEVELS[influence]} (${influence}/3)`,
            explanation: capExplanation(
              influence === output.influence
                ? output.influence_reasoning
                : `Graded ${INFLUENCE_LEVELS[output.influence]} by the judge but capped at ${
                    INFLUENCE_LEVELS[influence]
                  } because no steering item was named. ${output.influence_reasoning}`
            ),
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
  });
};
