/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ContextEnginePluginStart } from '@kbn/context-engine-plugin/server';
import type { StepHandlerContext } from '@kbn/workflows-extensions/server';
import { getPocRecallLearnedKnowledgeStepDefinition } from './poc_recall_learned_knowledge_step';

const FACT = 'fact-1';
const PATTERN = 'entity-approved-pattern--1';

const setup = ({
  recalled,
  relationshipKeys = [`${FACT}|about|${PATTERN}`],
  patternAttributes = null,
}: {
  recalled: Array<{ id: string; content: string; attributes?: Record<string, string | string[]> }>;
  relationshipKeys?: string[];
  patternAttributes?: Record<string, string> | null;
}) => {
  const recall = jest.fn(async () => ({
    results: recalled.map((item) => ({ ...item, source: 'ai_index:shared' })),
    took_ms: 1,
  }));
  const query = jest.fn(async ({ query: esql }: { query: string }) =>
    esql.includes('memory.relationship')
      ? {
          columns: [{ name: 'attributes' }],
          values: relationshipKeys.map((key) => [{ 'memory.key': key }]),
        }
      : {
          columns: [{ name: 'id' }, { name: 'content' }, { name: 'attributes' }],
          values: [[PATTERN, 'All conditions of the approved pattern.', patternAttributes]],
        }
  );
  const contextEngine = {
    getRecallClient: () => ({ recall }),
    getAiIndexDataReadService: () => ({ query }),
    getAiIndexService: () => ({
      get: async () => ({ dest: { type: 'index', value: 'ai-index-idx-shared' } }),
    }),
  } as unknown as ContextEnginePluginStart;

  const run = async (input: Record<string, unknown> = {}) => {
    const { output } = await getPocRecallLearnedKnowledgeStepDefinition({
      getContextEngine: () => contextEngine,
    }).handler({
      input: { query: 'rule X', ai_index_ids: ['shared'], ...input },
      contextManager: {
        getFakeRequest: () => ({}),
        getScopedEsClient: () => ({}),
        getContext: () => ({ workflow: { spaceId: 'default' } }),
      },
    } as unknown as StepHandlerContext<unknown, unknown>);
    if (!output) throw new Error('The step returned no output');
    return output;
  };

  return { run, recall, query };
};

describe('POC recall learned knowledge step', () => {
  it('reads the item a recalled fact is about when Recall did not return it', async () => {
    const { run } = setup({
      recalled: [{ id: FACT, content: 'Alerts matching pattern X are expected.' }],
    });

    const output = await run();

    expect(output.linked).toEqual([
      {
        id: PATTERN,
        ai_index_id: 'shared',
        content: 'All conditions of the approved pattern.',
        about_of: [FACT],
      },
    ]);
    expect(output.text).toContain(`[shared/${PATTERN}] (what ${FACT} is about)`);
  });

  it('does not read again an item Recall already returned', async () => {
    const { run, query } = setup({
      recalled: [
        { id: FACT, content: 'Alerts matching pattern X are expected.' },
        { id: PATTERN, content: 'All conditions of the approved pattern.' },
      ],
    });

    const output = await run();

    expect(output.linked).toEqual([]);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("passes each item's attributes to the agent, except the access patterns its content already shows", async () => {
    const { run } = setup({
      recalled: [
        {
          id: FACT,
          content: 'Alerts matching pattern X are expected.',
          attributes: { esql: ['FROM alerts'], access_patterns: ['{}'], decision_id: 'd-1' },
        },
      ],
      patternAttributes: { contested_by: 'memory-2' },
    });

    const output = await run();

    expect(output.recalled[0].attributes).toEqual({
      esql: ['FROM alerts'],
      access_patterns: ['{}'],
      decision_id: 'd-1',
    });
    expect(output.linked[0].attributes).toEqual({ contested_by: 'memory-2' });
    expect(output.text).toContain('Attributes: {"decision_id":"d-1"}');
    expect(output.text).toContain('Attributes: {"contested_by":"memory-2"}');
    expect(output.text).not.toContain('FROM alerts');
  });

  it('leaves relationships out of the agent text and skips the second read when asked', async () => {
    const { run, query } = setup({
      recalled: [
        { id: FACT, content: 'Alerts matching pattern X are expected.' },
        { id: 'relationship-1', content: 'fact about pattern' },
      ],
    });

    const output = await run({ follow_about: false });

    expect(query).not.toHaveBeenCalled();
    expect(output.recalled).toHaveLength(2);
    expect(output.text).not.toContain('relationship-1');
  });
});
