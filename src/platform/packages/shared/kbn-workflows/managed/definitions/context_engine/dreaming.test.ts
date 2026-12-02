/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import type { ContextEngineDreamingWorkflowTemplateValues } from '.';
import { CONTEXT_ENGINE_DREAMING_WORKFLOW } from '.';
import { createWorkflowLiquidEngine } from '../../../common/utils/create_workflow_liquid_engine/create_workflow_liquid_engine';

interface Step {
  name: string;
  type: string;
  condition?: string;
  'on-failure'?: { continue?: boolean };
  'max-iterations'?: number;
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

const pageSteps = (workflow: { steps: Step[] }): Step[] =>
  findStep(workflow.steps, 'drain').steps ?? [];

const findStep = (steps: Step[], name: string): Step => {
  const step = steps.find((candidate) => candidate.name === name);
  if (!step) {
    throw new Error(`No step named '${name}'`);
  }
  return step;
};

const values: ContextEngineDreamingWorkflowTemplateValues = {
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

const render = (overrides: Partial<ContextEngineDreamingWorkflowTemplateValues> = {}) =>
  parse(CONTEXT_ENGINE_DREAMING_WORKFLOW.yamlTemplate({ ...values, ...overrides }));

describe('CONTEXT_ENGINE_DREAMING_WORKFLOW', () => {
  it('writes the dreaming config into the consts exactly as given', () => {
    expect(render().consts).toEqual({
      ai_index_id: 'support-cases',
      memories_index: 'ai-index-idx-support-cases',
      drain_budget_seconds: 1440,
      connector_id: 'my-connector',
      instructions: values.instructions,
      fact_types: values.factTypes,
      entity_types: values.entityTypes,
    });
  });

  it('names the instance after its AI index and queues on its memory concurrency key', () => {
    const workflow = render();

    expect(workflow.name).toBe('Dreaming: support-cases');
    expect(workflow.settings.concurrency).toEqual({
      key: 'context-engine-memory-support-cases-0123456789abcdef',
      strategy: 'queue',
      max: 1,
      'queue-size': 10,
      'queue-ttl': '24h',
    });
  });

  it('runs on the configured schedule and on demand, and starts disabled', () => {
    const workflow = render();

    expect(workflow.enabled).toBe(false);
    expect(workflow.triggers).toEqual([
      { type: 'scheduled', with: { every: '90m' } },
      expect.objectContaining({ type: 'manual' }),
    ]);
  });

  it('takes only optional inputs on demand, so a manual run needs no form', () => {
    const [, manual] = render().triggers;

    expect(Object.keys(manual.inputs.properties)).toEqual(['dry_run', 'since', 'after']);
    expect(manual.inputs).not.toHaveProperty('required');
  });

  it('starts from the given time, else after the last memory the last run read, else since the last run', () => {
    const init = findStep(render().steps, 'init').with as Record<string, string>;
    const engine = createWorkflowLiquidEngine();
    const lastRun = { output: { since: '2026-11-01T00:00:00.000Z' } };
    const lastOutput = (resumeFrom: string, resumeAfterId: string) => ({
      output: { context: { output: { resume_from: resumeFrom, resume_after_id: resumeAfterId } } },
    });
    const cursor = (scope: Record<string, unknown>) => ({
      from: engine.parseAndRenderSync(init.resume_from, scope),
      after: engine.parseAndRenderSync(init.resume_after_id, scope),
    });

    expect(cursor({ inputs: {}, steps: { last_run: lastRun } })).toEqual({
      from: '2026-11-01T00:00:00.000Z',
      after: '',
    });
    expect(
      cursor({ inputs: {}, steps: { last_run: lastRun, last_output: lastOutput('', '') } })
    ).toEqual({ from: '2026-11-01T00:00:00.000Z', after: '' });
    expect(
      cursor({
        inputs: {},
        steps: { last_run: lastRun, last_output: lastOutput('2026-10-20T00:00:00.000Z', 'm-9') },
      })
    ).toEqual({ from: '2026-10-20T00:00:00.000Z', after: 'm-9' });
    expect(
      cursor({
        inputs: { since: '2026-10-01T00:00:00.000Z' },
        steps: { last_run: lastRun, last_output: lastOutput('2026-10-20T00:00:00.000Z', 'm-9') },
      })
    ).toEqual({ from: '2026-10-01T00:00:00.000Z', after: '' });
  });

  it('starts from the saved cursor before the last run output, unless given a time', () => {
    const init = findStep(render().steps, 'init').with as Record<string, string>;
    const engine = createWorkflowLiquidEngine();
    const lastRun = { output: { since: '2026-11-01T00:00:00.000Z' } };
    const lastOutput = {
      output: {
        context: { output: { resume_from: '2026-10-20T00:00:00.000Z', resume_after_id: 'm-old' } },
      },
    };
    const cursor = (scope: Record<string, unknown>) => ({
      from: engine.parseAndRenderSync(init.resume_from, scope),
      after: engine.parseAndRenderSync(init.resume_after_id, scope),
    });
    const steps = (saved: Record<string, unknown>) => ({
      last_run: lastRun,
      last_output: lastOutput,
      saved_cursor: { output: saved },
    });

    expect(
      cursor({
        inputs: {},
        steps: steps({ found: true, from: '2026-11-05T00:00:00.000Z', after: 'm-9' }),
      })
    ).toEqual({ from: '2026-11-05T00:00:00.000Z', after: 'm-9' });
    expect(
      cursor({ inputs: {}, steps: steps({ found: true, from: '2026-11-05T00:00:00.000Z' }) })
    ).toEqual({ from: '2026-11-05T00:00:00.000Z', after: '' });
    expect(cursor({ inputs: {}, steps: steps({ found: false }) })).toEqual({
      from: '2026-10-20T00:00:00.000Z',
      after: 'm-old',
    });
    expect(
      cursor({
        inputs: { since: '2026-10-01T00:00:00.000Z' },
        steps: steps({ found: true, from: '2026-11-05T00:00:00.000Z', after: 'm-9' }),
      })
    ).toEqual({ from: '2026-10-01T00:00:00.000Z', after: '' });
    expect(
      cursor({
        inputs: { since: '2026-10-01T00:00:00.000Z', after: 'm-4' },
        steps: steps({ found: true, from: '2026-11-05T00:00:00.000Z', after: 'm-9' }),
      })
    ).toEqual({ from: '2026-10-01T00:00:00.000Z', after: 'm-4' });
  });

  it('reads history only when it is given no time and has no saved cursor', () => {
    const history = findStep(render().steps, 'history');
    const condition = (scope: Record<string, unknown>) =>
      createWorkflowLiquidEngine().evalValueSync(
        String(history.condition).slice(3, -2).trim(),
        scope
      );

    expect(condition({ inputs: {}, steps: { saved_cursor: { output: { found: false } } } })).toBe(
      true
    );
    expect(condition({ inputs: {}, steps: { saved_cursor: { output: { found: true } } } })).toBe(
      false
    );
    expect(
      condition({
        inputs: { since: '2026-10-01' },
        steps: { saved_cursor: { output: { found: false } } },
      })
    ).toBe(false);
    expect((history.steps ?? []).map(({ name }) => name)).toEqual(['last_run', 'resume']);
  });

  it('reads the saved cursor of its AI index, never older than the longest window', () => {
    expect(findStep(render().steps, 'saved_cursor')).toEqual({
      name: 'saved_cursor',
      type: 'context-engine.getDreamingCursor',
      with: { ai_index_id: '{{ consts.ai_index_id }}', source: 'memories', max_hours: 720 },
    });
  });

  it('saves the cursor after each page is written, so a later failure loses at most that page', () => {
    const page = pageSteps(render());
    const names = page.map(({ name }) => name);
    const checkpoint = findStep(page, 'checkpoint');
    const [save] = checkpoint.steps ?? [];
    const engine = createWorkflowLiquidEngine();
    const evaluate = (expression: unknown, variables: Record<string, unknown>) =>
      engine.parseAndRenderSync(String(expression), {
        variables,
        execution: { startedAt: new Date('2026-11-09T12:00:00.000Z') },
      });

    expect(names.indexOf('checkpoint')).toBeGreaterThan(names.indexOf('dream'));
    expect(names.indexOf('checkpoint')).toBeLessThan(names.indexOf('clock'));
    expect(checkpoint.condition).toBe('${{ inputs.dry_run != true and inputs.since == blank }}');
    expect(save).toEqual(expect.objectContaining({ type: 'context-engine.setDreamingCursor' }));
    expect(save.with?.source).toBe('memories');
    expect(
      evaluate(save.with?.from, { resume_from: '2026-11-05T00:00:00.000Z', resume_after_id: 'm-9' })
    ).toBe('2026-11-05T00:00:00.000Z');
    expect(evaluate(save.with?.after, { resume_after_id: 'm-9' })).toBe('m-9');
    expect(evaluate(save.with?.from, { resume_from: '', resume_after_id: '' })).toBe(
      '2026-11-09T12:00:00.000Z'
    );
  });

  it('sets the step size, iteration and Liquid limits itself rather than taking the engine defaults', () => {
    const workflow = render();
    const dream = findStep(pageSteps(workflow), 'dream');

    expect(workflow.settings['max-step-size']).toBe('10mb');
    expect(workflow.settings.liquid).toEqual({
      parseLimit: 150000,
      renderLimit: 2000,
      memoryLimit: 30000000,
    });
    expect(findStep(dream.steps ?? [], 'batches')['max-iterations']).toBe(500);
  });

  it('measures the run from its start, the clock the run timeout uses', () => {
    const init = findStep(render().steps, 'init').with as Record<string, string>;
    const startedAt = new Date('2026-11-30T10:00:00.000Z');

    expect(
      createWorkflowLiquidEngine().evalValueSync(String(init.started_at).slice(3, -2).trim(), {
        execution: { startedAt },
      })
    ).toBe(String(startedAt.getTime() / 1000));
  });

  it('reads each page after the cursor the previous page left', () => {
    const read = findStep(pageSteps(render()), 'read_memories');
    const engine = createWorkflowLiquidEngine();
    const variables = { resume_from: '2026-10-20T00:00:00.000Z', resume_after_id: 'm-9' };

    expect(read.type).toBe('context-engine.readSessionMemories');
    expect(read.with?.ai_index_id).toBe('{{ consts.ai_index_id }}');
    expect(engine.parseAndRenderSync(String(read.with?.since), { variables })).toBe(
      '2026-10-20T00:00:00.000Z'
    );
    expect(engine.parseAndRenderSync(String(read.with?.after), { variables })).toBe('m-9');
  });

  describe('draining a backlog', () => {
    const engine = createWorkflowLiquidEngine();
    const evaluate = (expression: unknown, scope: Record<string, unknown>) =>
      engine.evalValueSync(String(expression).slice(3, -2).trim(), scope);
    const drain = () => findStep(render().steps, 'drain');
    const consts = { drain_budget_seconds: 1440 };

    it('loops pages in a while step, bounded by max-iterations and 80% of the run timeout', () => {
      const workflow = render();

      expect(drain().type).toBe('while');
      expect(drain()['max-iterations']).toBe(100);
      expect(workflow.consts.drain_budget_seconds).toBe(0.8 * 30 * 60);
      expect(workflow.settings.timeout).toBe('30m');
    });

    it('continues only while the last page was capped, a page fits the budget, and it is not a dry run', () => {
      const run = (variables: Record<string, unknown>, inputs: Record<string, unknown> = {}) =>
        evaluate(drain().condition, { variables, inputs, consts });
      const capped = {
        resume_after_id: 'm-9',
        projected_s: 600,
        cursor: 't|9',
        previous_cursor: 't|8',
      };

      expect(run(capped)).toBe(true);
      expect(run({ ...capped, resume_after_id: '' })).toBe(false);
      expect(run({ ...capped, projected_s: 1500 })).toBe(false);
      expect(run({ ...capped, previous_cursor: 't|9' })).toBe(false);
      expect(run(capped, { dry_run: true })).toBe(false);
    });

    it('projects the next page to take as long as the slowest page so far', () => {
      const steps = drain().steps ?? [];
      const clock = findStep(steps, 'clock').with as Record<string, string>;
      const budget = findStep(steps, 'budget').with as Record<string, string>;
      const startedAt = Math.floor(Date.now() / 1000) - 300;
      const variables = { started_at: String(startedAt), elapsed_s: 100 };
      const elapsed = Number(evaluate(clock.elapsed_s, { variables }));
      const slowestSoFar = (previous: number) =>
        Number(
          evaluate(clock.slowest_page_s, { variables: { ...variables, slowest_page_s: previous } })
        );

      expect(elapsed).toBeGreaterThanOrEqual(300);
      expect(slowestSoFar(0)).toBeGreaterThanOrEqual(200);
      expect(slowestSoFar(900)).toBe(900);
      expect(
        Number(
          evaluate(budget.projected_s, {
            variables: { elapsed_s: elapsed, slowest_page_s: 900 },
          })
        )
      ).toBe(elapsed + 900);
    });

    it('adds the pages up into one total', () => {
      const page = findStep(drain().steps ?? [], 'page').with as Record<string, string>;

      expect(
        evaluate(page.memories_total, {
          variables: { memories_total: 500 },
          steps: { read_memories: { output: { memories: [1, 2, 3] } } },
        })
      ).toBe(503);
      expect(findStep(render().steps, 'output_result').with).toEqual(
        expect.objectContaining({ memories: '${{ variables.memories_total | default: 0 }}' })
      );
    });

    it('queues the next run of the same workflow when it stopped at a cap, not on a dry run or a test run', () => {
      const more = findStep(render().steps, 'more_memories');
      const moved = { cursor: 't|9', start_cursor: 't|1' };
      const [queue] = more.steps ?? [];

      expect(
        evaluate(more.condition, { variables: { resume_after_id: 'm-9', ...moved }, inputs: {} })
      ).toBe(true);
      expect(
        evaluate(more.condition, { variables: { resume_after_id: '', ...moved }, inputs: {} })
      ).toBe(false);
      expect(
        evaluate(more.condition, {
          variables: { resume_after_id: 'm-9', ...moved },
          inputs: { dry_run: true },
        })
      ).toBe(false);
      expect(
        evaluate(more.condition, {
          variables: { resume_after_id: 'm-9', cursor: 't|1', start_cursor: 't|1' },
          inputs: {},
        })
      ).toBe(false);
      expect(
        evaluate(more.condition, {
          variables: { resume_after_id: 'm-9', ...moved },
          inputs: {},
          execution: { isTestRun: true },
        })
      ).toBe(false);
      const body = (queue.with as { body: { inputs: { since: string; after: string } } }).body
        .inputs;
      const queued = (scope: Record<string, unknown>) => ({
        since: engine.parseAndRenderSync(body.since, scope),
        after: engine.parseAndRenderSync(body.after, scope),
      });
      const variables = { resume_from: 't9', resume_after_id: 'm-9' };
      expect(queued({ inputs: {}, variables })).toEqual({ since: '', after: '' });
      expect(queued({ inputs: { since: 't1' }, variables })).toEqual({ since: 't9', after: 'm-9' });
      expect(queue).toEqual(
        expect.objectContaining({
          type: 'kibana.request',
          'on-failure': { continue: true },
          with: expect.objectContaining({
            method: 'POST',
            path: '/s/{{ workflow.spaceId }}/api/workflows/workflow/{{ workflow.id }}/run',
          }),
        })
      );
    });
  });

  it('reads the last run output only when it is not given a time and there is a last run', () => {
    const resume = findStep(findStep(render().steps, 'history').steps ?? [], 'resume');
    const engine = createWorkflowLiquidEngine();
    const condition = (scope: Record<string, unknown>) =>
      engine.evalValueSync(String(resume.condition).slice(3, -2).trim(), scope);
    const lastRun = { output: { last_success: { execution_id: 'run-1' } } };

    expect(condition({ inputs: {}, steps: { last_run: lastRun } })).toBe(true);
    expect(condition({ inputs: {}, steps: { last_run: { output: {} } } })).toBe(false);
    expect(condition({ inputs: { since: '2026-10-01' }, steps: { last_run: lastRun } })).toBe(
      false
    );
    expect(resume.steps).toEqual([
      expect.objectContaining({
        type: 'kibana.request',
        with: expect.objectContaining({
          method: 'GET',
          query: { includeOutput: true, omitStepExecutions: true },
        }),
      }),
    ]);
  });

  it('outputs where the memory read stopped, so the next run resumes there', () => {
    const active = findStep(pageSteps(render()), 'page').with;
    const output = findStep(render().steps, 'output_result').with;

    expect(active).toEqual(
      expect.objectContaining({
        resume_from: '{{ steps.read_memories.output.resume_from }}',
        resume_after_id: '{{ steps.read_memories.output.resume_after_id }}',
        previous_cursor: '{{ variables.cursor }}',
        cursor:
          '{{ steps.read_memories.output.resume_from }}|{{ steps.read_memories.output.resume_after_id }}',
      })
    );
    expect(output).toEqual(
      expect.objectContaining({
        resume_from: '{{ variables.resume_from }}',
        resume_after_id: '{{ variables.resume_after_id }}',
      })
    );
  });

  it('ends a dry run cancelled, so it does not move the window the next run reads', () => {
    const dryRun = findStep(render().steps, 'dry_run_result');

    expect(dryRun.condition).toBe('${{ inputs.dry_run == true }}');
    expect(dryRun.steps).toEqual([
      expect.objectContaining({ type: 'workflow.output', status: 'cancelled' }),
    ]);
  });

  it('passes dry_run to every write and totals what each batch did', () => {
    const batches = findStep(findStep(pageSteps(render()), 'dream').steps ?? [], 'batches');
    const apply = findStep(batches.steps ?? [], 'apply_changes');
    const tally = findStep(batches.steps ?? [], 'tally');
    const engine = createWorkflowLiquidEngine();
    const earlier = { id: 'fact-1', change: 'created', type: 'fact.policy', title: 'Refunds' };
    const later = { id: 'fact-2', change: 'deleted' };
    const tallied = (output: Record<string, unknown>) => {
      const scope = {
        variables: { created: 1, updated: 2, deleted: 0, rejected: 1, would_write: [earlier] },
        steps: { apply_changes: { output } },
      };
      return Object.fromEntries(
        Object.entries(tally.with ?? {}).map(([key, value]) => [
          key,
          engine.evalValueSync(String(value).slice(3, -2).trim(), scope),
        ])
      );
    };
    const counts = { created: 2, updated: 1, deleted: 1, rejected: [{ item: 'x', reason: 'y' }] };

    expect(apply.with).toEqual(
      expect.objectContaining({ dry_run: '${{ inputs.dry_run == true }}' })
    );
    expect(tallied({ ...counts, would_write: [later] })).toEqual({
      created: 3,
      updated: 3,
      deleted: 1,
      rejected: 2,
      would_write: [earlier, later],
    });
    expect(tallied(counts).would_write).toEqual([earlier]);
  });

  it('reports every batch of a dry run in one list', () => {
    const [output] = findStep(render().steps, 'dry_run_result').steps ?? [];

    expect(output.with).toEqual(
      expect.objectContaining({ would_write: '${{ variables.would_write }}' })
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

    const prompt = (
      overrides: Partial<ContextEngineDreamingWorkflowTemplateValues> = {},
      {
        memories = [memory],
        existingItems = [existing, deleted],
      }: {
        memories?: Array<Record<string, unknown>>;
        existingItems?: Array<Record<string, unknown>>;
      } = {}
    ) => {
      const workflow = render(overrides);
      const batches = findStep(findStep(pageSteps(workflow), 'dream').steps ?? [], 'batches');
      const consolidate = findStep(batches.steps ?? [], 'consolidate');
      return createWorkflowLiquidEngine().parseAndRenderSync(String(consolidate.with?.prompt), {
        consts: workflow.consts,
        foreach: { item: memories },
        steps: {
          read_existing: {
            output: { hits: { hits: existingItems.map((source) => ({ _source: source })) } },
          },
        },
      });
    };

    it('lists the configured types and instructions, then the memories and existing items', () => {
      const rendered = prompt();

      expect(rendered).toContain(
        'FACT TYPES:\n- preference: Something a customer likes.\nENTITY TYPES:\n'
      );
      expect(rendered).toContain(
        '- customer: A loyalty member. (attributes: loyalty_number, tier)\n- city\n'
      );
      expect(rendered).toContain(`INSTRUCTIONS:\n\n${values.instructions}\n`);
      expect(rendered).toContain(`MEMORIES (one per line):\n${JSON.stringify(memory)}\n`);
      expect(rendered).toContain(JSON.stringify(existing));
      expect(rendered).not.toContain('"Gone"');
    });

    it('tells the model to leave a person-edited item as it is', () => {
      expect(prompt()).toContain(
        'An EXISTING item with attributes["memory.edited_by"] was edited by a person, and its text cannot change. When a memory changes or contradicts what it says, write what the memory says as a new item, and do not return the edited item\'s ref for that memory.'
      );
    });

    it('shares the extraction rules of trace dreaming', () => {
      const rendered = prompt();

      expect(rendered).toContain('counts as much as its main point');
      expect(rendered).toContain('Keep lists whole.');
      expect(rendered).toContain('the small ones too');
      expect(rendered).toContain(
        'write the latest value and keep the earlier ones with when they held'
      );
      expect(rendered).toContain(
        'give dates in full rather than as "yesterday" or "next week", working them out from when the memory was saved (its updated_at)'
      );
      expect(rendered).toContain('Name each entity by its canonical name, the same way every time');
    });

    it('dates what happened from when the memory was saved, and keeps unnamed entities', () => {
      const rendered = prompt();

      expect(rendered).toContain(
        'without saying when, write when it was known, such as "as of January 8, 2023", from when the memory was saved'
      );
      expect(rendered).toContain(
        "Something the MEMORIES do not name, such as the user's sister, is still an entity"
      );
      expect(rendered).toContain(
        'with what tells it apart when they say, such as "Sister" or "Older sister"'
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
        'of the kinds configured below:\n- facts: separate pieces of knowledge, each readable on its own.\n- entities: the things the memories are about, each with a summary of what is known about it.\n\nYou are given'
      );
      expect(factsOnly).toContain(
        'of the kinds configured below:\n- facts: separate pieces of knowledge, each readable on its own.\n\nYou are given'
      );
      expect(factsOnly).toContain('keep every name, number, code and date exactly as stated');
      expect(factsOnly).toContain('write a fact for each');
      expect(factsOnly).not.toContain('Give every entity a content summary');
      expect(entitiesOnly).toContain(
        'of the kinds configured below:\n- entities: the things the memories are about, each with a summary of what is known about it.\n\nYou are given'
      );
      expect(entitiesOnly).toContain('Give every entity a content summary');
      expect(entitiesOnly).not.toContain('Facts are read on their own');
    });

    it('shows only the existing items with the same permissions as the memories', () => {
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

  it('batches only memories with the same permissions, 100 at a time', () => {
    const batches = findStep(findStep(pageSteps(render()), 'dream').steps ?? [], 'batches');
    const audience = (name: string) => ({
      kibana: { privileges: [{ space: 'default', name: [name], count: 1 }] },
    });
    const open = Array.from({ length: 130 }, (_, index) => ({ id: `open-${index}` }));
    const memories = [
      ...open,
      { id: 'a-1', permissions: audience('ai_index:a/read') },
      { id: 'b-1', permissions: audience('ai_index:b/read') },
      { id: 'a-2', permissions: audience('ai_index:a/read') },
    ];
    const rendered: Array<Array<{ id: string }>> = JSON.parse(
      createWorkflowLiquidEngine().parseAndRenderSync(String(batches.foreach), {
        steps: { read_memories: { output: { memories } } },
      })
    );

    expect(rendered.map((batch) => batch.map(({ id }) => id))).toEqual([
      open.slice(0, 100).map(({ id }) => id),
      open.slice(100).map(({ id }) => id),
      ['a-1', 'a-2'],
      ['b-1'],
    ]);
  });

  it('reads existing facts and entities with what each is for', () => {
    const batches = findStep(findStep(pageSteps(render()), 'dream').steps ?? [], 'batches');
    const readExisting = findStep(batches.steps ?? [], 'read_existing').with;

    expect(readExisting?._source).toEqual(expect.arrayContaining(['description', 'content']));
    expect(readExisting?.query?.bool?.should).toEqual([
      { prefix: { type: { value: 'fact.' } } },
      { prefix: { type: { value: 'entity.' } } },
    ]);
  });

  it('asks the model for entities and facts, and nothing else', () => {
    const batches = findStep(findStep(pageSteps(render()), 'dream').steps ?? [], 'batches');
    const { schema } = findStep(batches.steps ?? [], 'consolidate').with as {
      schema: {
        properties: Record<string, { items: { properties: Record<string, unknown> } }>;
        required: string[];
      };
    };

    expect(Object.keys(schema.properties)).toEqual(['entities', 'facts']);
    expect(schema.required).toEqual(['entities', 'facts']);
  });

  it('names every item by its title, as EXISTING shows it', () => {
    const batches = findStep(findStep(pageSteps(render()), 'dream').steps ?? [], 'batches');
    const { schema } = findStep(batches.steps ?? [], 'consolidate').with as {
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
    expect(CONTEXT_ENGINE_DREAMING_WORKFLOW.yamlTemplate(values)).not.toMatch(/relationship/i);
  });

  it('checks whether to dream before reading memories or calling a model', () => {
    const { steps } = render();

    expect(steps.map(({ name }: { name: string }) => name)).toEqual([
      'status',
      'paused',
      'saved_cursor',
      'history',
      'init',
      'cursor',
      'drain',
      'more_memories',
      'dry_run_result',
      'output_result',
    ]);
    expect(steps[0].type).toBe('context-engine.getDreamingStatus');
  });

  it('cancels a paused run, so it does not move the window the next run reads', () => {
    const paused = findStep(render().steps, 'paused');

    expect(paused.condition).toBe('${{ steps.status.output.dream != true }}');
    expect(paused.steps).toEqual([
      expect.objectContaining({ type: 'workflow.output', status: 'cancelled' }),
    ]);
  });
});
