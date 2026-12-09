/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { INTENT_SEEDS } from '@kbn/nightshift-investigations-plugin/server/lib/intent_router/seeds';
import { readIntentRoutingDataset, readStrategyVariants } from './datasets';

const writeDataset = (texts: string[]) => {
  const path = join(mkdtempSync(join(tmpdir(), 'intent-routing-')), 'dataset.json');
  writeFileSync(
    path,
    JSON.stringify({
      dataset: 'nightshift/test',
      examples: texts.map((text, index) => ({
        input: { text },
        output: { intent: 'ask' },
        metadata: { case_id: `case-${index}`, split: 'heldout' },
      })),
    })
  );
  return path;
};

describe('readIntentRoutingDataset', () => {
  it('loads both splits of the bundled file, each with both intents', () => {
    for (const split of ['train', 'heldout'] as const) {
      const { examples } = readIntentRoutingDataset({ split });
      expect(new Set(examples.map(({ output }) => output?.intent))).toEqual(
        new Set(['ask', 'investigate'])
      );
      expect(examples.every(({ metadata }) => metadata?.split === split)).toBe(true);
    }
  });

  it('rejects an example that repeats a router seed', () => {
    const path = writeDataset(['fresh question', ` ${INTENT_SEEDS[0].text.toUpperCase()} `]);
    expect(() => readIntentRoutingDataset({ path, split: 'heldout' })).toThrow(
      'Example case-1 repeats a router seed'
    );
  });
});

describe('readStrategyVariants', () => {
  it('parses variants separated by semicolons', () => {
    expect(readStrategyVariants('vector; decision,llm')).toEqual([['vector'], ['decision', 'llm']]);
  });

  it('rejects an unknown decider', () => {
    expect(() => readStrategyVariants('vector,keyword')).toThrow(
      'invalid variant "vector,keyword"'
    );
  });
});
