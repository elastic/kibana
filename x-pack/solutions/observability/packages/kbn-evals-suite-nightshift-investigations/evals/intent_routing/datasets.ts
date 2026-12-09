/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import type { EvaluationDataset } from '@kbn/evals';
import { DatasetTags } from '@kbn/evals-common';
import { INTENT_SEEDS } from '@kbn/nightshift-investigations-plugin/server/lib/intent_router/seeds';
import { z, lazySchema } from '@kbn/zod/v4';
import type { DeciderId, IntentRoutingExample, IntentRoutingSplit } from './types';
import { DECIDER_IDS, INTENT_ROUTING_SPLITS, intentRoutingExampleSchema } from './types';

const intentRoutingFileSchema = lazySchema(() =>
  z.object({
    dataset: z.string().min(1).max(200).startsWith('nightshift/'),
    description: z.string().max(2_000).optional(),
    tags: DatasetTags.default([]),
    examples: z.array(intentRoutingExampleSchema).min(1).max(5_000),
  })
);

/** Every strategy alone, each pair, and all three. */
export const DEFAULT_STRATEGY_VARIANTS: readonly DeciderId[][] = [
  ['vector'],
  ['decision'],
  ['llm'],
  ['vector', 'decision'],
  ['vector', 'llm'],
  ['decision', 'llm'],
  ['vector', 'decision', 'llm'],
];

/**
 * Reads `NIGHTSHIFT_INTENT_STRATEGIES`, variants separated by `;` and deciders by `,`, for example
 * `vector;vector,llm`. Unset runs every default variant.
 */
export const readStrategyVariants = (
  value = process.env.NIGHTSHIFT_INTENT_STRATEGIES
): DeciderId[][] => {
  if (!value?.trim()) {
    return DEFAULT_STRATEGY_VARIANTS.map((variant) => [...variant]);
  }
  return value.split(';').map((variant) => {
    const ids = variant.split(',').map((id) => id.trim());
    const unknown = ids.filter((id) => !(DECIDER_IDS as readonly string[]).includes(id));
    if (unknown.length > 0 || ids.length === 0) {
      throw new Error(
        `NIGHTSHIFT_INTENT_STRATEGIES has an invalid variant "${variant}"; use deciders from ${DECIDER_IDS.join(
          ', '
        )}`
      );
    }
    return ids as DeciderId[];
  });
};

const readSplit = (value = process.env.NIGHTSHIFT_INTENT_ROUTING_SPLIT): IntentRoutingSplit => {
  const split = value?.trim() || 'heldout';
  if (!(INTENT_ROUTING_SPLITS as readonly string[]).includes(split)) {
    throw new Error(
      `NIGHTSHIFT_INTENT_ROUTING_SPLIT must be one of ${INTENT_ROUTING_SPLITS.join(', ')}`
    );
  }
  return split as IntentRoutingSplit;
};

const normalizeForComparison = (text: string) => text.trim().toLowerCase();

/**
 * Loads one split of the labeled mentions from `NIGHTSHIFT_INTENT_ROUTING_FILE`, falling back to the
 * bundled synthetic file. Report on `heldout` (the default) and tune thresholds on `train`. A text
 * that repeats a router seed is rejected, so the vector decider can't score by finding itself.
 */
export const readIntentRoutingDataset = ({
  path = process.env.NIGHTSHIFT_INTENT_ROUTING_FILE ?? join(__dirname, 'synthetic.json'),
  split = readSplit(),
}: { path?: string; split?: IntentRoutingSplit } = {}): EvaluationDataset<IntentRoutingExample> => {
  const file = intentRoutingFileSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  const seeds = new Set(INTENT_SEEDS.map(({ text }) => normalizeForComparison(text)));
  const caseIds = new Set<string>();
  for (const { input, metadata } of file.examples) {
    if (caseIds.has(metadata.case_id)) {
      throw new Error(`Duplicate case_id: ${metadata.case_id}`);
    }
    caseIds.add(metadata.case_id);
    if (seeds.has(normalizeForComparison(input.text))) {
      throw new Error(`Example ${metadata.case_id} repeats a router seed`);
    }
  }
  const examples = file.examples.filter(({ metadata }) => metadata.split === split);
  if (examples.length === 0) {
    throw new Error(`No examples in the ${split} split of ${path}`);
  }
  return {
    name: `${file.dataset}-${split}`,
    description: file.description ?? 'Slack mentions labeled ask or investigate.',
    tags: DatasetTags.parse([...new Set(['nightshift', 'intent-routing', split, ...file.tags])]),
    examples,
  };
};
