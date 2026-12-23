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
  mode?: string;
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
      batch_workflow_id: 'system-context-engine-batch-dreaming-support-cases-0123456789abcdef',
      drain_budget_seconds: 1440,
      batch_size: 100,
      checkpoint_delay_seconds: 30,
      first_run_since: '1970-01-01T00:00:00.000Z',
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

  it('reads all of history on a first run, and since where the last run stopped on a later one', () => {
    const init = findStep(render().steps, 'init').with as Record<string, string>;
    const engine = createWorkflowLiquidEngine();
    const consts = render().consts;
    const firstRun = { output: { first_run: true, since: '2026-12-15T00:00:00.000Z' } };
    const laterRun = { output: { first_run: false, since: '2026-11-01T00:00:00.000Z' } };
    const from = (scope: Record<string, unknown>, overrides: Record<string, unknown> = {}) =>
      engine.parseAndRenderSync(init.resume_from, {
        consts: { ...consts, ...overrides },
        ...scope,
      });

    expect(from({ inputs: {}, steps: { last_run: firstRun } })).toBe('1970-01-01T00:00:00.000Z');
    expect(from({ inputs: {}, steps: { last_run: laterRun } })).toBe('2026-11-01T00:00:00.000Z');
    expect(
      from(
        { inputs: {}, steps: { last_run: firstRun } },
        { first_run_since: '2026-01-01T00:00:00.000Z' }
      )
    ).toBe('2026-01-01T00:00:00.000Z');
    expect(
      from({ inputs: { since: '2026-10-01T00:00:00.000Z' }, steps: { last_run: firstRun } })
    ).toBe('2026-10-01T00:00:00.000Z');
    expect(
      from({
        inputs: {},
        steps: { saved_cursor: { output: { found: true, from: '2026-11-20T00:00:00.000Z' } } },
      })
    ).toBe('2026-11-20T00:00:00.000Z');
    expect(
      from({
        inputs: {},
        steps: {
          last_run: firstRun,
          saved_cursor: { output: { found: true, from: '2025-03-04T05:06:07.000Z' } },
        },
      })
    ).toBe('2025-03-04T05:06:07.000Z');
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

  it('reads the saved cursor of its AI index as saved, however old, so a backlog drains in full', () => {
    expect(findStep(render().steps, 'saved_cursor')).toEqual({
      name: 'saved_cursor',
      type: 'context-engine.getDreamingCursor',
      with: { ai_index_id: '{{ consts.ai_index_id }}', source: 'memories' },
    });
  });

  describe('checkpoint', () => {
    const engine = createWorkflowLiquidEngine();
    const startedAt = new Date('2026-11-09T12:00:00.000Z');
    const checkpoint = () => findStep(pageSteps(render()), 'checkpoint');
    const inner = (name: string) => findStep(checkpoint().steps ?? [], name);
    const readBoundary = Date.parse('2026-11-09T12:30:00.000Z') / 1000;
    // The state at the checkpoint, with the last position the page read to.
    const variables = (resumeFrom: string, resumeAfterId: string) => ({
      resume_from: resumeFrom,
      resume_after_id: resumeAfterId,
      read_boundary: readBoundary,
      resume_from_s: Date.parse(resumeFrom || '1970-01-01T00:00:00Z') / 1000,
    });
    const renderWith = (expression: unknown, scope: Record<string, unknown>) =>
      engine.parseAndRenderSync(String(expression), { execution: { startedAt }, ...scope });
    const holds = (condition: unknown, scope: Record<string, unknown>) =>
      engine.evalValueSync(String(condition).slice(3, -2).trim(), scope);

    it('saves the cursor after each page is written, so a later failure loses at most that page', () => {
      const names = pageSteps(render()).map(({ name }) => name);

      expect(names.indexOf('checkpoint')).toBeGreaterThan(names.indexOf('dream'));
      expect(names.indexOf('checkpoint')).toBeLessThan(names.indexOf('clock'));
      expect(checkpoint().condition).toBe(
        '${{ inputs.dry_run != true and inputs.since == blank }}'
      );
    });

    it('takes the read time before the read, minus the delay', () => {
      const names = pageSteps(render()).map(({ name }) => name);
      const { read_boundary: boundary } = findStep(pageSteps(render()), 'read_clock').with as {
        read_boundary: string;
      };

      expect(names.indexOf('read_clock')).toBeLessThan(names.indexOf('read_memories'));
      const seconds = engine.evalValueSync(boundary.slice(3, -2).trim(), {
        consts: { checkpoint_delay_seconds: 30 },
      }) as number;
      expect(Math.abs(Date.now() / 1000 - 30 - seconds)).toBeLessThan(5);
    });

    it('reads the last position as epoch seconds, to compare with the boundary', () => {
      const { resume_from_s: seconds } = inner('last_position').with as { resume_from_s: string };
      const evaluate = (resumeFrom: string) =>
        engine.evalValueSync(seconds.slice(3, -2).trim(), {
          variables: { resume_from: resumeFrom },
        });

      expect(evaluate('2026-11-09T12:30:20.123Z')).toBe(Date.parse('2026-11-09T12:30:20Z') / 1000);
      expect(Number(evaluate(''))).not.toBeGreaterThan(readBoundary);
    });

    it('saves where a capped page stopped when that is at or before the boundary', () => {
      const save = findStep(inner('settled_page').steps ?? [], 'save_cursor');

      expect(save.type).toBe('context-engine.setDreamingCursor');
      expect(save.with?.source).toBe('memories');
      // A page that ended in the boundary second keeps its tie-breaker, so nothing at that time is skipped.
      for (const resumeFrom of ['2026-11-09T12:10:00.000Z', '2026-11-09T12:30:00.000Z']) {
        const scope = { variables: variables(resumeFrom, 'm-9') };
        expect(holds(inner('late_page').condition, scope)).toBe(false);
        expect(holds(inner('settled_page').condition, scope)).toBe(true);
        expect(renderWith(save.with?.from, scope)).toBe(resumeFrom);
        expect(renderWith(save.with?.after, scope)).toBe('m-9');
      }
    });

    it('saves the boundary, with no tie-breaker, when a capped page ended after it', () => {
      const late = inner('late_page');
      const save = findStep(late.steps ?? [], 'save_boundary');
      const scope = { variables: variables('2026-11-09T12:30:20.000Z', 'm-9') };

      expect(holds(late.condition, scope)).toBe(true);
      expect(holds(inner('settled_page').condition, scope)).toBe(false);
      expect(renderWith(save.with?.from, scope)).toBe('2026-11-09T12:30:00.000Z');
      expect(save.with).not.toHaveProperty('after');
    });

    it('saves the boundary, not the run start, when the read was not capped', () => {
      const late = inner('late_page');
      const save = findStep(late.steps ?? [], 'save_boundary');
      const scope = { variables: variables('', '') };

      expect(holds(late.condition, scope)).toBe(true);
      expect(holds(inner('settled_page').condition, scope)).toBe(false);
      expect(renderWith(save.with?.from, scope)).toBe('2026-11-09T12:30:00.000Z');
      expect(JSON.stringify(checkpoint())).not.toContain('startedAt');
    });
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
    expect(findStep(dream.steps ?? [], 'batches').mode).toBe('fail-fast');
    expect(findStep(dream.steps ?? [], 'tally')['max-iterations']).toBe(100);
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

    expect(read.type).toBe('context-engine.readSessionMemoryBatches');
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
          steps: { read_memories: { output: { count: 3 } } },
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
        batches: '${{ steps.read_memories.output.batches }}',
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

  it('runs the batches the read made in parallel, four at a time, each as a workflow of its own', () => {
    const dream = findStep(pageSteps(render()), 'dream');
    const batches = findStep(dream.steps ?? [], 'batches');

    expect(dream.condition).toBe('${{ variables.batches.size > 0 }}');
    expect(findStep(pageSteps(render()), 'read_memories').with).toEqual(
      expect.objectContaining({ size: 500, batch_size: '${{ consts.batch_size }}' })
    );
    expect(batches).toEqual(
      expect.objectContaining({
        type: 'parallel',
        foreach: '{{ variables.batches | json }}',
        concurrency: 4,
      })
    );
    expect(batches.steps).toEqual([
      {
        name: 'dream_batch',
        type: 'workflow.execute',
        with: {
          'workflow-id': '{{ consts.batch_workflow_id }}',
          inputs: {
            ids: '${{ foreach.item }}',
            run_id: '${{ execution.id }}',
            dry_run: '${{ inputs.dry_run == true }}',
          },
        },
      },
    ]);
  });

  it('totals what each batch did', () => {
    const dream = findStep(pageSteps(render()), 'dream');
    const tally = findStep(findStep(dream.steps ?? [], 'tally').steps ?? [], 'add_batch');
    const engine = createWorkflowLiquidEngine();
    const earlier = { id: 'fact-1', change: 'created', type: 'fact.policy', title: 'Refunds' };
    const later = { id: 'fact-2', change: 'deleted' };
    const tallied = (output: Record<string, unknown>) => {
      const scope = {
        variables: { created: 1, updated: 2, deleted: 0, rejected: 1, would_write: [earlier] },
        foreach: { item: { output } },
      };
      return Object.fromEntries(
        Object.entries(tally.with ?? {}).map(([key, value]) => [
          key,
          engine.evalValueSync(String(value).slice(3, -2).trim(), scope),
        ])
      );
    };
    const counts = { created: 2, updated: 1, deleted: 1, rejected: 1 };

    expect(tallied({ ...counts, would_write: [later] })).toEqual({
      created: 3,
      updated: 3,
      deleted: 1,
      rejected: 2,
      would_write: [earlier, later],
    });
    expect(tallied({ ...counts, would_write: [] }).would_write).toEqual([earlier]);
  });

  it('reports every batch of a dry run in one list', () => {
    const [output] = findStep(render().steps, 'dry_run_result').steps ?? [];

    expect(output.with).toEqual(
      expect.objectContaining({ would_write: '${{ variables.would_write }}' })
    );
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
