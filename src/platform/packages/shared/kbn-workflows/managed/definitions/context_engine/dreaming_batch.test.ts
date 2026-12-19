/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import type { ContextEngineDreamingBatchWorkflowTemplateValues } from '.';
import { CONTEXT_ENGINE_DREAMING_BATCH_WORKFLOW } from '.';
import { createWorkflowLiquidEngine } from '../../../common/utils/create_workflow_liquid_engine/create_workflow_liquid_engine';

interface Step {
  name: string;
  type: string;
  condition?: string;
  'on-failure'?: { continue?: boolean };
  foreach?: string;
  steps?: Step[];
  with?: {
    memories?: string;
    collapse?: unknown;
    query?: { bool?: Record<string, unknown> };
    _source?: string[];
    [key: string]: unknown;
  };
}

const findStepIn = (steps: Step[], name: string): Step | undefined => {
  for (const step of steps) {
    const found = step.name === name ? step : findStepIn(step.steps ?? [], name);
    if (found) {
      return found;
    }
  }
  return undefined;
};

const findStep = (steps: Step[], name: string): Step => {
  const step = findStepIn(steps, name);
  if (!step) {
    throw new Error(`No step named '${name}'`);
  }
  return step;
};

const evaluate = (expression: unknown, scope: Record<string, unknown>) =>
  createWorkflowLiquidEngine().evalValueSync(String(expression).slice(3, -2).trim(), scope);

const values: ContextEngineDreamingBatchWorkflowTemplateValues = {
  aiIndexId: 'support-cases',
  instanceKey: 'support-cases-0123456789abcdef',
  memoriesIndex: 'ai-index-idx-support-cases',
  intervalMinutes: 90,
  connectorId: 'my-connector',
  instructions: 'Remember what customers "prefer": seats, meals.\nSkip __FACT_TYPES__ and {{ x }}.',
  factTypes: [{ type: 'preference', description: 'Something a customer likes.' }],
  entityTypes: [
    { type: 'customer', description: 'A loyalty member.', attributes: ['loyalty_number', 'tier'] },
    { type: 'city' },
  ],
  relationshipTypes: [
    { type: 'lives_in', description: 'A customer lives in a city.' },
    { type: 'knows' },
  ],
};

const turnRef = { session_id: 'conv-1', turn_id: 'turn-2' };

const render = (overrides: Partial<ContextEngineDreamingBatchWorkflowTemplateValues> = {}) =>
  parse(CONTEXT_ENGINE_DREAMING_BATCH_WORKFLOW.yamlTemplate({ ...values, ...overrides }));

describe('CONTEXT_ENGINE_DREAMING_BATCH_WORKFLOW', () => {
  it('is a workflow of its own that only a parent run starts, named for its AI index', () => {
    const workflow = render();

    expect(workflow.name).toBe('Dreaming batch: support-cases');
    expect(workflow.enabled).toBe(true);
    expect(workflow.triggers).toEqual([
      {
        type: 'manual',
        inputs: expect.objectContaining({
          properties: {
            ids: expect.objectContaining({ type: 'array' }),
            turns: expect.objectContaining({ type: 'array' }),
            batch_tokens: expect.objectContaining({ type: 'number' }),
            run_id: expect.objectContaining({ type: 'string' }),
            dry_run: expect.objectContaining({ type: 'boolean' }),
          },
        }),
      },
    ]);
    expect(workflow.triggers[0].inputs).not.toHaveProperty('required');
    expect(workflow.settings).not.toHaveProperty('concurrency');
    expect(workflow.settings).toEqual(
      expect.objectContaining({
        'max-step-size': '10mb',
        liquid: { parseLimit: 150000, renderLimit: 2000, memoryLimit: 30000000 },
      })
    );
  });

  it('writes the dreaming config into the consts exactly as given', () => {
    expect(render().consts).toEqual({
      ai_index_id: 'support-cases',
      memories_index: 'ai-index-idx-support-cases',
      connector_id: 'my-connector',
      instructions: values.instructions,
      fact_types: values.factTypes,
      entity_types: values.entityTypes,
    });
  });

  it('loads the memories or the turns of the batch, whichever it is given, before anything else', () => {
    const steps = render().steps as Step[];
    const [memories, turns, sources] = steps;
    const loads = (step: Step, inputs: Record<string, unknown>) =>
      evaluate(step.condition, { inputs });

    expect(memories.steps).toEqual([
      {
        name: 'load_memories',
        type: 'context-engine.loadSessionMemories',
        with: { ai_index_id: '{{ consts.ai_index_id }}', ids: '${{ inputs.ids }}' },
      },
    ]);
    expect(turns.steps).toEqual([
      {
        name: 'load_transcripts',
        type: 'context-engine.loadSessionTranscripts',
        with: {
          ai_index_id: '{{ consts.ai_index_id }}',
          turns: '${{ inputs.turns }}',
          batch_tokens: '${{ inputs.batch_tokens }}',
        },
      },
    ]);
    expect(loads(memories, { ids: ['session-memory:m-1'] })).toBe(true);
    expect(loads(memories, { turns: [turnRef] })).toBe(false);
    expect(loads(turns, { turns: [turnRef] })).toBe(true);
    expect(loads(turns, { ids: ['session-memory:m-1'] })).toBe(false);
    expect(sources.type).toBe('data.set');
  });

  it('reads what it loaded as one list of sources, from either store', () => {
    const { with: set } = findStep(render().steps, 'sources');
    const sourcesOf = (steps: Record<string, unknown>) => evaluate(set?.sources, { steps });

    expect(sourcesOf({ load_memories: { output: { memories: [{ id: 'm-1' }] } } })).toEqual([
      { id: 'm-1' },
    ]);
    expect(sourcesOf({ load_transcripts: { output: { memories: [{ id: 't-1' }] } } })).toEqual([
      { id: 't-1' },
    ]);
    expect(sourcesOf({})).toEqual([]);
  });

  it('passes the sources it loaded to the write, without the text of the transcripts, and outputs what it did', () => {
    const steps = render().steps as Step[];
    const apply = findStep(steps, 'apply_changes');

    const dream = findStep(steps, 'dream');

    expect(steps.map(({ name }) => name)).toEqual([
      'memories',
      'turns',
      'sources',
      'dream',
      'batch_output',
    ]);
    expect((dream.steps ?? []).map(({ name }) => name)).toEqual([
      'rank_existing',
      'read_existing',
      'consolidate',
      'apply_changes',
    ]);
    expect(evaluate(dream.condition, { variables: { sources: [] } })).toBe(false);
    expect(evaluate(dream.condition, { variables: { sources: [{ id: 'm-1' }] } })).toBe(true);
    expect(apply.with).toEqual({
      ai_index_id: '{{ consts.ai_index_id }}',
      memories:
        '${{ steps.load_memories.output.memories | concat: steps.load_transcripts.output.memory_refs }}',
      changes: '${{ steps.consolidate.output.content }}',
      run_id: '${{ inputs.run_id | default: execution.id }}',
      dry_run: '${{ inputs.dry_run == true }}',
    });
    expect(
      evaluate(apply.with?.memories, {
        steps: {
          load_transcripts: {
            output: { memories: [{ id: 't-1', content: 'x' }], memory_refs: [{ id: 't-1' }] },
          },
        },
      })
    ).toEqual([{ id: 't-1' }]);
    expect(
      evaluate(apply.with?.memories, {
        steps: { load_memories: { output: { memories: [{ id: 'm-1', title: 'A' }] } } },
      })
    ).toEqual([{ id: 'm-1', title: 'A' }]);
    expect(findStep(steps, 'consolidate')['on-failure']).toEqual({
      retry: { 'max-attempts': 2, delay: '30s' },
    });
    expect(findStep(steps, 'batch_output').with).toEqual(
      expect.objectContaining({
        created: '${{ steps.apply_changes.output.created | default: 0 }}',
        rejected: '${{ steps.apply_changes.output.rejected | size | default: 0 }}',
      })
    );
  });

  describe('the consolidate prompt', () => {
    const memory = { id: 'm-1', type: 'memory.session_fact', title: 'Seat', content: 'Aisle.' };
    const existing = { id: 'fact-1', type: 'fact.preference', title: 'Bob likes aisles' };
    const deleted = {
      id: 'fact-2',
      type: 'fact.preference',
      title: 'Gone',
      governance: { lifecycle: { status: 'deleted' } },
    };

    const round = {
      id: 'session:conv-1/turn-2',
      type: 'session.turn',
      title: 'Agent conversation, turn ending 2026-11-11T13:12:03.357Z',
      content: 'User: I always want vegetarian meals.\nAssistant: Noted.',
      attributes: { 'session.id': 'conv-1', 'session.turn_id': 'turn-2' },
    };

    const prompt = (
      overrides: Partial<ContextEngineDreamingBatchWorkflowTemplateValues> = {},
      {
        memories = [memory],
        existingItems = [existing, deleted],
        inputs = { ids: ['m-1'] },
      }: {
        memories?: Array<Record<string, unknown>>;
        existingItems?: Array<Record<string, unknown>>;
        inputs?: Record<string, unknown>;
      } = {}
    ) => {
      const workflow = render(overrides);
      const consolidate = findStep(workflow.steps, 'consolidate');
      return createWorkflowLiquidEngine().parseAndRenderSync(String(consolidate.with?.prompt), {
        consts: workflow.consts,
        inputs,
        variables: { sources: memories },
        steps: {
          read_existing: {
            output: { hits: { hits: existingItems.map((source) => ({ _source: source })) } },
          },
        },
      });
    };

    const roundsPrompt = () =>
      prompt({}, { memories: [round], inputs: { turns: [turnRef], batch_tokens: 50000 } });

    it('lists the configured types and instructions, then the sources and existing items', () => {
      const rendered = prompt();

      expect(rendered).toContain(
        'FACT TYPES:\n- preference: Something a customer likes.\nENTITY TYPES:\n'
      );
      expect(rendered).toContain(
        '- customer: A loyalty member. (attributes: loyalty_number, tier)\n- city\n'
      );
      expect(rendered).toContain(`INSTRUCTIONS:\n\n${values.instructions}\n`);
      expect(rendered).toContain(
        `SOURCES (one per line; occurred_at, when a source has one, is when it happened, and updated_at is when it was saved):\n${JSON.stringify(memory)}\n`
      );
      expect(rendered).toContain(JSON.stringify(existing));
      expect(rendered).not.toContain('"Gone"');
    });

    it('says how to read a memory only for memories, and a round only for rounds', () => {
      const forMemories = prompt();
      const forRounds = roundsPrompt();

      expect(forMemories).toContain(
        'EXISTING long-term items.\n\nThe SOURCES are memories. A memory is a note an agent chose to remember'
      );
      expect(forMemories).toContain('counts as much as its main point');
      expect(forMemories).not.toMatch(/\bround|Tool result|session:3f9c2e1a/);
      expect(forRounds).toContain(
        'EXISTING long-term items.\n\nThe SOURCES are rounds: transcripts of agent turns rebuilt from session events, whole sessions at a time.'
      );
      expect(forRounds).toContain('A tool result is evidence');
      expect(forRounds).toContain('up to 200 facts and 200 entities for the whole batch');
      expect(forRounds).toContain('A round too long for one batch comes in parts');
      expect(forRounds).toContain(
        'copied exactly as the SOURCES give them, such as "session:3f9c2e1a/turn-2".'
      );
      expect(forRounds).toContain(
        `SOURCES (one per line; each session's turns are together and in order, with its id in attributes["session.id"]; occurred_at, when a source has one, is when it happened, and updated_at is when it was saved):\n${JSON.stringify(
          round
        )}\n`
      );
      expect(forRounds).not.toContain('A memory is a note');
    });

    it('keeps lists whole for both, and what a page shows for rounds', () => {
      const lists =
        'Keep lists whole. When a source lists options, steps, fields, values or names, record every one, in the order given, rather than a few examples ("such as", "including", "and others").';

      expect(prompt()).toContain(`${lists}\n\nRecord every piece of knowledge`);
      expect(roundsPrompt()).toContain(
        `${lists} The same goes for what a page, dialog, menu or dropdown shows`
      );
      expect(roundsPrompt()).toContain(
        'how many stages remain.\n\nRecord every piece of knowledge'
      );
    });

    it('gives memories and rounds the same rules for what to write', () => {
      // What follows how to read the sources, up to the sources themselves.
      const rules = (rendered: string) =>
        rendered
          .slice(
            rendered.indexOf('Record every piece of knowledge'),
            rendered.indexOf('SOURCES (one per line')
          )
          .replace(', such as a query a tool ran that returned rows', '')
          .replace(', such as "session:3f9c2e1a/turn-2"', '');

      expect(rules(roundsPrompt())).toBe(rules(prompt()));
      expect(rules(prompt())).toContain('the small ones too');
      expect(rules(prompt())).toContain(
        'Return only changes. Update an existing item by repeating its id as ref with the new values; create one with a new key like "new:1", unique in your answer; delete one with delete: true.'
      );
      expect(rules(prompt())).toContain(
        'write the latest value and keep the earlier ones with when they held'
      );
      expect(rules(prompt())).toContain(
        'give dates in full rather than as "yesterday" or "next week", working them out from when the source happened (its occurred_at, or its updated_at when it has none)'
      );
      expect(rules(prompt())).toContain(
        'Name each entity by its canonical name, the same way every time'
      );
    });

    it('shows rounds the existing items too, so a turn read again updates what it left', () => {
      const rendered = roundsPrompt();

      expect(rendered.slice(rendered.indexOf('EXISTING (one item per line'))).toContain(
        JSON.stringify(existing)
      );
      expect(rendered).toContain(
        'When a source restates or confirms an existing item, return its ref with that source in source_memory_ids even if nothing else changes'
      );
    });

    it('dates what happened from when the source happened, and keeps unnamed entities', () => {
      const rendered = prompt();

      expect(rendered).toContain(
        'without saying when, write when it was known, such as "as of January 8, 2023", from that same time'
      );
      expect(rendered).toContain(
        "Something the SOURCES do not name, such as the user's sister, is still an entity"
      );
      expect(rendered).toContain(
        'with what tells it apart when they say, such as "Sister" or "Older sister"'
      );
    });

    it('tells the model to leave a person-edited item as it is', () => {
      expect(prompt()).toContain(
        'An EXISTING item with attributes["memory.edited_by"] was edited by a person, and its text cannot change. When a source changes or contradicts what it says, write what the source says as a new item, and do not return the edited item\'s ref for that source.'
      );
    });

    it('tells the model not to create a kind with no types configured', () => {
      expect(prompt({ entityTypes: [] })).toContain(
        'ENTITY TYPES:\nnone: do not create entities.\n\nINSTRUCTIONS:'
      );
      expect(prompt({ factTypes: [] })).toContain(
        'FACT TYPES:\nnone: do not create facts.\nENTITY TYPES:'
      );
    });

    it('describes only the kinds that are configured', () => {
      const all = prompt();
      const factsOnly = prompt({ entityTypes: [] });
      const entitiesOnly = prompt({ factTypes: [] });

      expect(all).toContain(
        'of the kinds configured below:\n- facts: separate pieces of knowledge, each readable on its own.\n- entities: the things the sources are about, each with a summary of what is known about it.\n\nYou are given'
      );
      expect(factsOnly).toContain(
        'of the kinds configured below:\n- facts: separate pieces of knowledge, each readable on its own.\n\nYou are given'
      );
      expect(factsOnly).toContain('keep every name, number, code and date exactly as stated');
      expect(factsOnly).toContain('write a fact for each');
      expect(factsOnly).not.toContain('Give every entity a content summary');
      expect(entitiesOnly).toContain(
        'of the kinds configured below:\n- entities: the things the sources are about, each with a summary of what is known about it.\n\nYou are given'
      );
      expect(entitiesOnly).toContain('Give every entity a content summary');
      expect(entitiesOnly).not.toContain('Facts are read on their own');
    });

    it('shows only the existing items with the same permissions as the sources', () => {
      const audience = (name: string) => ({
        kibana: { privileges: [{ space: 'default', name: [name], count: 1 }] },
      });
      const open = { id: 'fact-open', type: 'fact.preference', title: 'Open' };
      const teamA = { ...open, id: 'fact-a', permissions: audience('ai_index:a/read') };
      const teamB = { ...open, id: 'fact-b', permissions: audience('ai_index:b/read') };
      const shown = (memories: Array<Record<string, unknown>>) => {
        const rendered = prompt({}, { memories, existingItems: [open, teamA, teamB] });
        return rendered.slice(rendered.indexOf('EXISTING'));
      };

      const forOpen = shown([memory]);
      const forTeamA = shown([{ ...memory, permissions: teamA.permissions }]);

      expect(forOpen).toContain('"fact-open"');
      expect(forOpen).not.toMatch(/"fact-a"|"fact-b"/);
      expect(forTeamA).toContain('"fact-a"');
      expect(forTeamA).not.toMatch(/"fact-open"|"fact-b"/);
    });

    it('never asks for relationships or links between items', () => {
      const rendered = prompt();

      expect(rendered).not.toMatch(/relationship|relates_to|about field/i);
    });
  });

  it('reads the existing facts and entities most like the batch first, not the newest ones', () => {
    const rankExisting = findStep(render().steps, 'rank_existing').with;
    const readExisting = findStep(render().steps, 'read_existing').with;
    const bool = rankExisting?.query?.bool as {
      filter: Array<Record<string, unknown>>;
      should: Array<Record<string, any>>;
    };
    const engine = createWorkflowLiquidEngine();
    const memories = [
      { id: 'session-memory:m-1', title: 'Seat', content: 'Bob wants an aisle seat.' },
      { id: 'session-memory:m-2', title: 'Meal', content: 'Bob is vegetarian.' },
    ];
    const scope = {
      variables: { sources: memories },
      steps: { load_memories: { output: { memories } } },
    };
    const [cited, title, content] = bool.should;

    expect(readExisting?._source).toEqual(expect.arrayContaining(['description', 'content']));
    expect(readExisting?._source).not.toContain('references');
    expect(rankExisting?.size).toBe(300);
    expect(rankExisting?.sort).toEqual([{ _score: 'desc' }, { updated_at: 'desc' }]);
    expect(rankExisting?.collapse).toEqual({ field: 'id' });
    expect(readExisting?.size).toBe(300);
    expect(readExisting?.sort).toEqual([{ updated_at: 'desc' }]);
    expect(readExisting?.collapse).toEqual({ field: 'id' });
    expect(
      engine.evalValueSync(
        String((readExisting?.query?.bool?.filter as Array<{ terms: { id: string } }>)[0].terms.id)
          .slice(3, -2)
          .trim(),
        {
          steps: {
            rank_existing: {
              output: { hits: { hits: [{ fields: { id: { first: 'fact-1' } } }] } },
            },
          },
        }
      )
    ).toEqual(['fact-1']);
    expect(bool.filter[0]).toEqual({
      bool: {
        should: [
          { prefix: { type: { value: 'fact.' } } },
          { prefix: { type: { value: 'entity.' } } },
        ],
        minimum_should_match: 1,
      },
    });
    expect(bool).not.toHaveProperty('minimum_should_match');
    expect(
      engine.evalValueSync(String(cited.terms['references.uri']).slice(3, -2).trim(), scope)
    ).toEqual(['session-memory://m-1', 'session-memory://m-2']);
    expect(cited.terms.boost).toBeGreaterThan(1);
    expect(engine.parseAndRenderSync(title.match.title.query, scope).trim()).toBe('Seat Meal');
    expect(engine.parseAndRenderSync(content.match.content.query, scope).trim()).toBe(
      'Bob wants an aisle seat. Bob is vegetarian.'
    );
  });

  it('finds the existing items that cite the turns of a batch, and searches by what was said in them', () => {
    const bool = findStep(render().steps, 'rank_existing').with?.query?.bool as {
      should: Array<Record<string, any>>;
    };
    const engine = createWorkflowLiquidEngine();
    const rounds = [
      // A session id can hold what looks like a prefix: only the one at the start is a prefix.
      { id: 'session:my-session:1/turn-1', title: 'Agent conversation', content: 'User: Hi.' },
      { id: 'session:conv-2/turn-4', title: 'Agent conversation', content: 'User: Bye.' },
    ];
    const scope = {
      variables: { sources: rounds },
      steps: { load_transcripts: { output: { memories: rounds } } },
    };
    const [cited, title, content] = bool.should;

    expect(
      engine.evalValueSync(String(cited.terms['references.uri']).slice(3, -2).trim(), scope)
    ).toEqual(['session://my-session:1/turn-1', 'session://conv-2/turn-4']);
    expect(engine.parseAndRenderSync(title.match.title.query, scope).trim()).toBe('');
    expect(engine.parseAndRenderSync(content.match.content.query, scope).trim()).toBe(
      'User: Hi. User: Bye.'
    );
  });

  it('keeps what it searches by within a bound, however large its memories are', () => {
    const bool = findStep(render().steps, 'rank_existing').with?.query?.bool as {
      should: Array<Record<string, any>>;
    };
    const memories = Array.from({ length: 100 }, (_, index) => ({
      id: `m-${index}`,
      title: `Title ${index} `.repeat(100),
      content: 'word '.repeat(4000),
    }));
    const scope = {
      variables: { sources: memories },
      steps: { load_memories: { output: { memories } } },
    };
    const engine = createWorkflowLiquidEngine();

    expect(
      engine.parseAndRenderSync(bool.should[1].match.title.query, scope).length
    ).toBeLessThanOrEqual(1003);
    expect(
      engine.parseAndRenderSync(bool.should[2].match.content.query, scope).length
    ).toBeLessThanOrEqual(3003);
  });

  it('renders the prompt of a full batch of large memories well within the Liquid render time limit', () => {
    const workflow = render();
    const consolidate = findStep(workflow.steps, 'consolidate');
    const audience = {
      kibana: { privileges: [{ space: 'default', name: ['ai_index:a/read'], count: 1 }] },
    };
    const memory = (index: number) => ({
      id: `m-${index}`,
      type: 'memory.session',
      title: `Session ${index}`,
      content: `Session ${index}: ${'The customer asked about seats, meals and refunds. '.repeat(
        400
      )}`,
      updated_at: '2026-11-01T00:00:00.000Z',
      attributes: { source: 'chat' },
      permissions: audience,
    });
    const existing = (index: number) => ({
      id: `fact-${index}`,
      type: 'fact.preference',
      title: `Fact ${index}`,
      content: 'The customer prefers aisle seats. '.repeat(100),
      permissions: audience,
    });
    const memories = Array.from({ length: 100 }, (_, index) => memory(index));
    const engine = createWorkflowLiquidEngine();

    const startedAt = Date.now();
    const rendered = engine.parseAndRenderSync(String(consolidate.with?.prompt), {
      consts: workflow.consts,
      inputs: { ids: memories.map(({ id }) => id) },
      variables: { sources: memories },
      steps: {
        read_existing: {
          output: {
            hits: {
              hits: Array.from({ length: 300 }, (_, index) => ({ _source: existing(index) })),
            },
          },
        },
      },
    });
    const elapsed = Date.now() - startedAt;

    expect(rendered.length).toBeGreaterThan(100 * 20 * 1024);
    expect(rendered).toContain('"m-99"');
    expect(rendered).toContain('"fact-299"');
    expect(elapsed).toBeLessThan(1000);
  });

  it('asks the model for entities and facts, and nothing else', () => {
    const { schema } = findStep(render().steps, 'consolidate').with as {
      schema: {
        properties: Record<string, { items: { properties: Record<string, unknown> } }>;
        required: string[];
      };
    };

    expect(Object.keys(schema.properties)).toEqual(['entities', 'facts']);
    expect(schema.required).toEqual(['entities', 'facts']);
  });

  it('names every item by its title, as EXISTING shows it', () => {
    const { schema } = findStep(render().steps, 'consolidate').with as {
      schema: { properties: Record<string, { items: { properties: Record<string, unknown> } }> };
    };

    for (const { items } of Object.values(schema.properties)) {
      expect(items.properties).toHaveProperty('title');
      expect(items.properties).not.toHaveProperty('name');
    }
  });

  it('keeps empty type lists as lists', () => {
    expect(render({ factTypes: [], entityTypes: [] }).consts).toEqual(
      expect.objectContaining({ fact_types: [], entity_types: [] })
    );
  });

  it('builds no relationships: the relationships workflow links what dreaming writes', () => {
    expect(CONTEXT_ENGINE_DREAMING_BATCH_WORKFLOW.yamlTemplate(values)).not.toMatch(
      /relationship/i
    );
  });
});
