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
const MEMORY = 'memory-1';
const TRIAGE = 'service_account:kibana/alertzero_alert_triage';

const setup = ({
  recalled,
  relationshipKeys = [`${FACT}|about|${PATTERN}`],
  patternAttributes = null,
  memories = [],
  memoryError,
  citations = [],
}: {
  recalled: Array<{ id: string; content: string; attributes?: Record<string, string | string[]> }>;
  relationshipKeys?: string[];
  patternAttributes?: Record<string, string> | null;
  memories?: Array<{ id: string; content: string; attributes?: Record<string, string> }>;
  memoryError?: Error;
  citations?: Array<[string, string[]]>;
}) => {
  const recall = jest.fn(async ({ include }: { include: string[] }) => {
    if (!include.includes('session_memory')) {
      return {
        results: recalled.map((item) => ({ ...item, source: 'ai_index:shared' })),
        took_ms: 1,
      };
    }
    if (memoryError) throw memoryError;
    return {
      results: memories.map((memory) => ({
        ...memory,
        source: 'session_memory',
        session_id: 'investigation-1',
        date: '2026-12-03T10:00:00.000Z',
      })),
      took_ms: 1,
    };
  });
  const query = jest.fn(async ({ query: esql }: { query: string }) => {
    if (esql.includes('memory.relationship')) {
      return {
        columns: [{ name: 'attributes' }],
        values: relationshipKeys.map((key) => [{ 'memory.key': key }]),
      };
    }
    if (esql.includes('references.uri')) {
      return {
        columns: [{ name: 'id' }, { name: 'references.uri' }],
        values: citations,
      };
    }
    return {
      columns: [{ name: 'id' }, { name: 'content' }, { name: 'attributes' }],
      values: [[PATTERN, 'All conditions of the approved pattern.', patternAttributes]],
    };
  });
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

  it("reads another identity's session memory in a call of its own and labels it as recent memory", async () => {
    const { run, recall } = setup({
      recalled: [],
      memories: [
        {
          id: MEMORY,
          content: 'Analyst-approved Alert Triage decision.',
          attributes: { source: 'alertzero.alert_triage.decision' },
        },
      ],
    });

    const output = await run({ recent_memory_of: TRIAGE });

    expect(recall).toHaveBeenNthCalledWith(1, { query: 'rule X', include: ['ai_index:shared'] });
    expect(recall).toHaveBeenNthCalledWith(2, {
      query: 'rule X',
      userId: TRIAGE,
      include: ['session_memory'],
    });
    expect(output.recalled).toEqual([]);
    expect(output.recent).toEqual([
      {
        id: MEMORY,
        user_id: TRIAGE,
        session_id: 'investigation-1',
        date: '2026-12-03T10:00:00.000Z',
        content: 'Analyst-approved Alert Triage decision.',
        attributes: { source: 'alertzero.alert_triage.decision' },
      },
    ]);
    expect(output.recent_text).toContain(
      `[session_memory/${MEMORY}] Recent memory of ${TRIAGE}, written 2026-12-03T10:00:00.000Z in session investigation-1. One record of one event`
    );
    expect(output.recent_text).toContain('not learned knowledge');
    expect(output.text).toBe('');
  });

  it('reports a failed recent memory read and still returns the learned knowledge', async () => {
    const { run } = setup({
      recalled: [{ id: FACT, content: 'Alerts matching pattern X are expected.' }],
      memoryError: new Error('Acting on the memory of another user requires manage_memory.'),
    });

    const output = await run({ recent_memory_of: TRIAGE, follow_about: false });

    expect(output.recent_error).toBe(
      'Acting on the memory of another user requires manage_memory.'
    );
    expect(output.recent).toEqual([]);
    expect(output.recalled).toHaveLength(1);
    expect(output.text).toContain(`[shared/${FACT}]`);
  });

  it('marks a learned item that cites a recent memory, on both sides', async () => {
    const { run } = setup({
      recalled: [
        { id: FACT, content: 'Alerts matching pattern X are expected.' },
        { id: PATTERN, content: 'All conditions of the approved pattern.' },
      ],
      memories: [{ id: MEMORY, content: 'Analyst-approved Alert Triage decision.' }],
      citations: [
        [FACT, [`session-memory://${MEMORY}`, 'workflow://dreaming']],
        [PATTERN, ['session-memory://another-memory']],
      ],
    });

    const output = await run({ recent_memory_of: TRIAGE });

    expect(output.recalled.find(({ id }) => id === FACT)?.learned_from_recent).toEqual([MEMORY]);
    expect(output.recalled.find(({ id }) => id === PATTERN)?.learned_from_recent).toBeUndefined();
    expect(output.text).toContain(
      `[shared/${FACT}] (learned from recent memory [session_memory/${MEMORY}]: the same source, not a second one)`
    );
    expect(output.recent_text).toContain(`Learned knowledge above cites it: [shared/${FACT}].`);
  });
});
