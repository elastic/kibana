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

const passSteps = (workflow: { steps: Step[] }): Step[] =>
  findStep(workflow.steps, 'drain').steps ?? [];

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

const namesOf = (step: Step): string[] => (step.steps ?? []).map(({ name }) => name);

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
      batch_tokens: 50000,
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

    expect(Object.keys(manual.inputs.properties)).toEqual([
      'dry_run',
      'since',
      'after',
      'transcripts_since',
      'transcripts_after',
    ]);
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

  describe('where the transcript read starts', () => {
    const engine = createWorkflowLiquidEngine();
    const consts = { first_run_since: '1970-01-01T00:00:00.000Z' };
    const init = () => findStep(render().steps, 'init').with as Record<string, string>;
    const cursor = (scope: Record<string, unknown>) => ({
      from: engine.parseAndRenderSync(init().transcripts_resume_from, { consts, ...scope }),
      after: engine.parseAndRenderSync(init().transcripts_resume_after, { consts, ...scope }),
    });
    const after = JSON.stringify(['session-1', 'e-9']);
    const lastOutput = (output: Record<string, unknown>) => ({ output: { context: { output } } });
    const saved = { output: { found: true, from: '2026-11-05T00:00:00.000Z', after } };

    it('starts from the saved cursor, then from where the last run stopped', () => {
      const last = lastOutput({
        transcripts_resume_from: '2026-10-20T00:00:00.000Z',
        transcripts_resume_after: JSON.stringify(['session-0', 'e-1']),
      });

      expect(
        cursor({ inputs: {}, steps: { saved_transcripts_cursor: saved, last_output: last } })
      ).toEqual({ from: '2026-11-05T00:00:00.000Z', after });
      expect(
        cursor({
          inputs: {},
          steps: { saved_transcripts_cursor: { output: { found: false } }, last_output: last },
        })
      ).toEqual({
        from: '2026-10-20T00:00:00.000Z',
        after: JSON.stringify(['session-0', 'e-1']),
      });
    });

    it('starts where a first run does when neither says, as a last run from before the merge does not', () => {
      const { from, after: tieBreaker } = cursor({
        inputs: {},
        steps: {
          saved_transcripts_cursor: { output: { found: false } },
          // The memory cursor of a run from before dreaming read transcripts.
          last_run: { output: { since: '2026-11-01T00:00:00.000Z' } },
          last_output: lastOutput({ resume_from: '2026-11-01T00:00:00.000Z' }),
        },
      });

      expect(from).toBe('1970-01-01T00:00:00.000Z');
      expect(tieBreaker).toBe('');
    });

    it('starts from the given time, which both reads share unless transcripts are given their own', () => {
      const steps = { saved_transcripts_cursor: saved };

      expect(cursor({ inputs: { since: '2026-10-01T00:00:00.000Z' }, steps })).toEqual({
        from: '2026-10-01T00:00:00.000Z',
        after: '',
      });
      expect(
        cursor({
          inputs: {
            since: '2026-10-01T00:00:00.000Z',
            after: 'm-4',
            transcripts_since: '2026-10-03T00:00:00.000Z',
            transcripts_after: after,
          },
          steps,
        })
      ).toEqual({ from: '2026-10-03T00:00:00.000Z', after });
    });

    it('ignores a time for transcripts alone, so the cursor it saves stays where the read stopped', () => {
      expect(
        cursor({
          inputs: {
            transcripts_since: '2026-12-01T00:00:00.000Z',
            transcripts_after: JSON.stringify(['session-2', 'e-2']),
          },
          steps: { saved_transcripts_cursor: saved },
        })
      ).toEqual({ from: '2026-11-05T00:00:00.000Z', after });
    });
  });

  it('reads history only when it is given no time and a store has no saved cursor', () => {
    const history = findStep(render().steps, 'history');
    const condition = (inputs: Record<string, unknown>, memories: boolean, transcripts: boolean) =>
      createWorkflowLiquidEngine().evalValueSync(String(history.condition).slice(3, -2).trim(), {
        inputs,
        steps: {
          saved_cursor: { output: { found: memories } },
          saved_transcripts_cursor: { output: { found: transcripts } },
        },
      });

    expect(condition({}, false, false)).toBe(true);
    expect(condition({}, true, false)).toBe(true);
    expect(condition({}, false, true)).toBe(true);
    expect(condition({}, true, true)).toBe(false);
    expect(condition({ since: '2026-10-01' }, false, false)).toBe(false);
    expect(namesOf(history)).toEqual(['last_run', 'resume']);
  });

  it('reads the saved cursor of each store of its AI index as saved, however old, so a backlog drains in full', () => {
    expect(findStep(render().steps, 'saved_cursor')).toEqual({
      name: 'saved_cursor',
      type: 'context-engine.getDreamingCursor',
      with: { ai_index_id: '{{ consts.ai_index_id }}', source: 'memories' },
    });
    expect(findStep(render().steps, 'saved_transcripts_cursor')).toEqual({
      name: 'saved_transcripts_cursor',
      type: 'context-engine.getDreamingCursor',
      with: { ai_index_id: '{{ consts.ai_index_id }}', source: 'transcripts' },
    });
  });

  describe('memories checkpoint', () => {
    const engine = createWorkflowLiquidEngine();
    const startedAt = new Date('2026-11-09T12:00:00.000Z');
    const memories = () => findStep(passSteps(render()), 'memories');
    const checkpoint = () => findStep(passSteps(render()), 'memories_checkpoint');
    const inner = (name: string) => findStep(checkpoint().steps ?? [], name);
    const readBoundary = Date.parse('2026-11-09T12:30:00.000Z') / 1000;
    // The state at the checkpoint, with the last position the page read to.
    const variables = (resumeFrom: string, resumeAfterId: string) => ({
      resume_from: resumeFrom,
      resume_after_id: resumeAfterId,
      read_boundary: readBoundary,
      memories_read_until: '2026-11-09T12:30:00.000Z',
      resume_from_s: Date.parse(resumeFrom || '1970-01-01T00:00:00Z') / 1000,
    });
    const renderWith = (expression: unknown, scope: Record<string, unknown>) =>
      engine.parseAndRenderSync(String(expression), { execution: { startedAt }, ...scope });
    const holds = (condition: unknown, scope: Record<string, unknown>) =>
      engine.evalValueSync(String(condition).slice(3, -2).trim(), scope);

    it('saves the cursor once the page is written and before the transcript read, so a later failure loses at most that page', () => {
      const names = namesOf(memories());

      expect(names.indexOf('memories_checkpoint')).toBeGreaterThan(names.indexOf('dream_memories'));
      expect(names[names.length - 1]).toBe('memories_checkpoint');
      expect(checkpoint().condition).toBe(
        '${{ inputs.dry_run != true and inputs.since == blank }}'
      );
    });

    it('takes the read time before the read, minus the delay, and keeps it as a time', () => {
      const names = namesOf(memories());
      const { read_boundary: boundary } = findStep(passSteps(render()), 'read_clock').with as {
        read_boundary: string;
      };
      const { memories_read_until: readUntil } = findStep(passSteps(render()), 'memories_page')
        .with as { memories_read_until: string };

      expect(renderWith(readUntil, { variables: { read_boundary: readBoundary } })).toBe(
        '2026-11-09T12:30:00.000Z'
      );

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

  describe('transcripts checkpoint', () => {
    const transcripts = () => findStep(passSteps(render()), 'transcripts');
    const checkpoint = () => findStep(passSteps(render()), 'transcripts_checkpoint');

    it('saves where the page stopped once it is written, so a later failure loses at most that page', () => {
      const names = namesOf(transcripts());

      expect(names.indexOf('transcripts_checkpoint')).toBeGreaterThan(
        names.indexOf('dream_transcripts')
      );
      expect(checkpoint().condition).toBe(
        '${{ inputs.dry_run != true and inputs.since == blank and variables.transcripts_failed != true }}'
      );
      expect(checkpoint().steps).toEqual([
        {
          name: 'save_transcripts_cursor',
          type: 'context-engine.setDreamingCursor',
          with: {
            ai_index_id: '{{ consts.ai_index_id }}',
            source: 'transcripts',
            from: '{{ variables.transcripts_resume_from }}',
            after: '{{ variables.transcripts_resume_after }}',
          },
        },
      ]);
    });
  });

  it('sets the step size, iteration and Liquid limits itself rather than taking the engine defaults', () => {
    const workflow = render();
    const steps = passSteps(workflow);

    expect(workflow.settings['max-step-size']).toBe('10mb');
    expect(workflow.settings.liquid).toEqual({
      parseLimit: 150000,
      renderLimit: 2000,
      memoryLimit: 30000000,
    });
    expect(findStep(steps, 'memory_batches').mode).toBe('fail-fast');
    expect(findStep(steps, 'transcript_batches').mode).toBe('settled');
    for (const tally of ['tally_memories', 'tally_transcripts']) {
      expect(findStep(steps, tally)['max-iterations']).toBe(100);
    }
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

  it('reads each page of memories after the cursor the previous page left', () => {
    const read = findStep(passSteps(render()), 'read_memories');
    const engine = createWorkflowLiquidEngine();
    const variables = { resume_from: '2026-10-20T00:00:00.000Z', resume_after_id: 'm-9' };

    expect(read.type).toBe('context-engine.readSessionMemoryBatches');
    expect(read.with?.ai_index_id).toBe('{{ consts.ai_index_id }}');
    expect(engine.parseAndRenderSync(String(read.with?.since), { variables })).toBe(
      '2026-10-20T00:00:00.000Z'
    );
    expect(engine.parseAndRenderSync(String(read.with?.after), { variables })).toBe('m-9');
  });

  it('reads each page of transcripts after the cursor the previous page left, leaving recent events', () => {
    const read = findStep(passSteps(render({ settleMinutes: 12 })), 'read_transcripts');
    const engine = createWorkflowLiquidEngine();
    const after = JSON.stringify(['session-1', 'e-9']);
    const variables = {
      transcripts_resume_from: '2026-10-20T00:00:00.000Z',
      transcripts_resume_after: after,
    };

    expect(read.type).toBe('context-engine.readSessionTranscripts');
    expect(read.with).toEqual(
      expect.objectContaining({
        ai_index_id: '{{ consts.ai_index_id }}',
        size: 1000,
        max_tokens: 600000,
        batch_tokens: '${{ consts.batch_tokens }}',
        settle_minutes: 12,
      })
    );
    expect(engine.parseAndRenderSync(String(read.with?.since), { variables })).toBe(
      '2026-10-20T00:00:00.000Z'
    );
    expect(engine.parseAndRenderSync(String(read.with?.after), { variables })).toBe(after);
    expect(findStep(passSteps(render()), 'read_transcripts').with?.settle_minutes).toBe(5);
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

    it('reads the transcripts, then the memories, of each pass', () => {
      expect(namesOf(drain())).toEqual(['transcripts', 'memories', 'pass', 'clock', 'budget']);
      expect(namesOf(findStep(drain().steps ?? [], 'memories'))).toEqual([
        'read_clock',
        'read_memories',
        'memories_page',
        'dream_memories',
        'memories_checkpoint',
      ]);
      expect(namesOf(findStep(drain().steps ?? [], 'transcripts'))).toEqual([
        'read_transcripts',
        'transcripts_page',
        'dream_transcripts',
        'transcripts_checkpoint',
      ]);
    });

    it('reads both stores in the first pass, then a store only while its last read was capped and moved', () => {
      const { with: start } = findStep(render().steps, 'init');
      const { with: pass } = findStep(drain().steps ?? [], 'pass');
      const reads = (name: string, variables: Record<string, unknown>) =>
        evaluate(findStep(drain().steps ?? [], name).condition, { variables });
      const left = (variables: Record<string, unknown>) => ({
        memories_left: evaluate(pass?.memories_left, { variables }),
        transcripts_left: evaluate(pass?.transcripts_left, { variables }),
      });

      expect(start).toEqual(
        expect.objectContaining({ memories_left: true, transcripts_left: true })
      );
      expect(reads('memories', { memories_left: true })).toBe(true);
      expect(reads('transcripts', { transcripts_left: true })).toBe(true);
      const moved = { memories_moved: true, transcripts_moved: true };
      const memoriesCapped = left({
        ...moved,
        resume_after_id: 'm-9',
        transcripts_resume_after: '',
      });
      expect(memoriesCapped).toEqual({ memories_left: true, transcripts_left: false });
      expect(reads('memories', memoriesCapped)).toBe(true);
      expect(reads('transcripts', memoriesCapped)).toBe(false);
      expect(
        left({ ...moved, resume_after_id: '', transcripts_resume_after: '["s","e"]' })
      ).toEqual({ memories_left: false, transcripts_left: true });
      expect(
        left({
          memories_moved: false,
          transcripts_moved: false,
          resume_after_id: 'm-9',
          transcripts_resume_after: '["s","e"]',
        })
      ).toEqual({ memories_left: false, transcripts_left: false });
    });

    it('tells whether a read moved its cursor from where the read stopped', () => {
      const memories = findStep(drain().steps ?? [], 'memories_page').with as Record<
        string,
        string
      >;
      const transcripts = findStep(drain().steps ?? [], 'transcripts_page').with as Record<
        string,
        string
      >;
      const memoriesMoved = (output: Record<string, unknown>) =>
        evaluate(memories.memories_moved, {
          variables: { resume_from: 't1', resume_after_id: 'm-1' },
          steps: { read_memories: { output } },
        });
      const transcriptsMoved = (output: Record<string, unknown>) =>
        evaluate(transcripts.transcripts_moved, {
          variables: { transcripts_resume_from: 't1', transcripts_resume_after: '["s","e1"]' },
          steps: { read_transcripts: { output } },
        });

      expect(memoriesMoved({ resume_from: 't1', resume_after_id: 'm-9' })).toBe(true);
      expect(memoriesMoved({ resume_from: 't2', resume_after_id: 'm-1' })).toBe(true);
      expect(memoriesMoved({ resume_from: 't1', resume_after_id: 'm-1' })).toBe(false);
      expect(transcriptsMoved({ resume_from: 't1', resume_after: '["s","e9"]' })).toBe(true);
      expect(transcriptsMoved({ resume_from: 't1', resume_after: '["s","e1"]' })).toBe(false);
    });

    it('continues only while a read was capped, a pass fits the budget, and it is not a dry run', () => {
      const run = (variables: Record<string, unknown>, inputs: Record<string, unknown> = {}) =>
        evaluate(drain().condition, { variables, inputs, consts });
      const capped = { memories_left: true, transcripts_left: false, projected_s: 600 };

      expect(run(capped)).toBe(true);
      expect(run({ ...capped, memories_left: false })).toBe(false);
      expect(run({ ...capped, memories_left: false, transcripts_left: true })).toBe(true);
      expect(run({ ...capped, projected_s: 1500 })).toBe(false);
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

    it('adds the pages of each store up into one total', () => {
      const memories = findStep(drain().steps ?? [], 'memories_page').with as Record<
        string,
        string
      >;
      const transcripts = findStep(drain().steps ?? [], 'transcripts_page').with as Record<
        string,
        string
      >;

      expect(
        evaluate(memories.memories_total, {
          variables: { memories_total: 500 },
          steps: { read_memories: { output: { count: 3 } } },
        })
      ).toBe(503);
      expect(
        evaluate(transcripts.rounds, {
          variables: { rounds: 40 },
          steps: { read_transcripts: { output: { turns: 2 } } },
        })
      ).toBe(42);
      expect(findStep(render().steps, 'output_result').with).toEqual(
        expect.objectContaining({
          memories: '${{ variables.memories_total | default: 0 }}',
          rounds: '${{ variables.rounds | default: 0 }}',
        })
      );
    });

    it('queues the next run of the same workflow when a read stopped at a cap, not on a dry run or a test run', () => {
      const more = findStep(render().steps, 'more_to_read');
      const [queue] = more.steps ?? [];
      const queues = (variables: Record<string, unknown>, scope: Record<string, unknown> = {}) =>
        evaluate(more.condition, { variables, inputs: {}, ...scope });
      const memoriesLeft = { memories_left: true, transcripts_left: false };

      expect(queues(memoriesLeft)).toBe(true);
      expect(queues({ memories_left: false, transcripts_left: true })).toBe(true);
      expect(queues({ memories_left: false, transcripts_left: false })).toBe(false);
      expect(queues(memoriesLeft, { inputs: { dry_run: true } })).toBe(false);
      expect(queues(memoriesLeft, { execution: { isTestRun: true } })).toBe(false);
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

    it('queues no run when the transcript read is stuck at a cap and the memories are read', () => {
      const { with: pass } = findStep(drain().steps ?? [], 'pass');
      const variables = {
        resume_after_id: '',
        memories_moved: true,
        transcripts_resume_after: '["s","e"]',
        transcripts_moved: false,
      };
      const left = {
        memories_left: evaluate(pass?.memories_left, { variables }),
        transcripts_left: evaluate(pass?.transcripts_left, { variables }),
      };

      expect(
        evaluate(findStep(render().steps, 'more_to_read').condition, {
          variables: { ...variables, ...left },
          inputs: {},
        })
      ).toBe(false);
    });

    it('gives the run it queues where each read stopped only when it was given a time itself', () => {
      const [queue] = findStep(render().steps, 'more_to_read').steps ?? [];
      const body = (queue.with as { body: { inputs: Record<string, string> } }).body.inputs;
      const queued = (scope: Record<string, unknown>) =>
        Object.fromEntries(
          Object.entries(body).map(([key, value]) => [key, engine.parseAndRenderSync(value, scope)])
        );
      const variables = {
        resume_from: 't9',
        resume_after_id: 'm-9',
        memories_read_until: 't8',
        transcripts_resume_from: 't7',
        transcripts_resume_after: '["s","e"]',
      };

      expect(queued({ inputs: {}, variables })).toEqual({
        since: '',
        after: '',
        transcripts_since: '',
        transcripts_after: '',
      });
      expect(queued({ inputs: { since: 't1' }, variables })).toEqual({
        since: 't9',
        after: 'm-9',
        transcripts_since: 't7',
        transcripts_after: '["s","e"]',
      });
      // A memory read that read everything returns no position: the next one starts where it read up to.
      expect(
        queued({
          inputs: { since: 't1' },
          variables: { ...variables, resume_from: '', resume_after_id: '' },
        })
      ).toEqual(expect.objectContaining({ since: 't8', after: '' }));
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

  it('outputs where each read stopped, so the next run resumes there', () => {
    const steps = passSteps(render());
    const output = findStep(render().steps, 'output_result').with;

    expect(findStep(steps, 'memories_page').with).toEqual(
      expect.objectContaining({
        batches: '${{ steps.read_memories.output.batches }}',
        resume_from: '{{ steps.read_memories.output.resume_from }}',
        resume_after_id: '{{ steps.read_memories.output.resume_after_id }}',
      })
    );
    expect(findStep(steps, 'transcripts_page').with).toEqual(
      expect.objectContaining({
        transcripts_resume_from: '{{ steps.read_transcripts.output.resume_from }}',
        transcripts_resume_after: '{{ steps.read_transcripts.output.resume_after }}',
      })
    );
    expect(output).toEqual(
      expect.objectContaining({
        resume_from: '{{ variables.resume_from }}',
        resume_after_id: '{{ variables.resume_after_id }}',
        transcripts_resume_from: '{{ variables.transcripts_resume_from }}',
        transcripts_resume_after: '{{ variables.transcripts_resume_after }}',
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

  it('runs the batches each read made in parallel, memories 4 at a time and transcripts 8, each as a run of the one batch workflow', () => {
    const steps = passSteps(render());
    const memoryBatches = findStep(steps, 'memory_batches');
    const transcriptBatches = findStep(steps, 'transcript_batches');

    expect(findStep(steps, 'dream_memories').condition).toBe('${{ variables.batches.size > 0 }}');
    expect(findStep(steps, 'dream_transcripts').condition).toBe(
      '${{ steps.read_transcripts.output.turns > 0 }}'
    );
    expect(findStep(steps, 'read_memories').with).toEqual(
      expect.objectContaining({ size: 500, batch_size: '${{ consts.batch_size }}' })
    );
    expect(memoryBatches).toEqual(
      expect.objectContaining({
        type: 'parallel',
        mode: 'fail-fast',
        foreach: '{{ variables.batches | json }}',
        concurrency: 4,
      })
    );
    expect(transcriptBatches).toEqual(
      expect.objectContaining({
        type: 'parallel',
        mode: 'settled',
        foreach: '{{ steps.read_transcripts.output.batches | json }}',
        concurrency: 8,
      })
    );
    expect(memoryBatches.steps).toEqual([
      {
        name: 'dream_memory_batch',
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
    expect(transcriptBatches.steps).toEqual([
      {
        name: 'dream_transcript_batch',
        type: 'workflow.execute',
        with: {
          'workflow-id': '{{ consts.batch_workflow_id }}',
          inputs: {
            turns: '${{ foreach.item }}',
            batch_tokens: '${{ consts.batch_tokens }}',
            run_id: '${{ execution.id }}',
            dry_run: '${{ inputs.dry_run == true }}',
          },
        },
      },
    ]);
  });

  it.each(['add_memory_batch', 'add_transcript_batch'])(
    'totals what each batch did (%s)',
    (name) => {
      const tally = findStep(passSteps(render()), name);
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
    }
  );

  describe('a failed transcript batch', () => {
    const engine = createWorkflowLiquidEngine();
    const evaluate = (expression: unknown, scope: Record<string, unknown>) =>
      engine.evalValueSync(String(expression).slice(3, -2).trim(), scope);
    const steps = () => passSteps(render());
    const results = [
      { index: 0, status: 'completed', output: { created: 1 } },
      { index: 1, status: 'failed', error: { message: 'No change set' } },
      { index: 2, status: 'timed_out' },
    ];

    it('does not fail the page step, and is kept for the end of the run', () => {
      const outcome = findStep(steps(), 'transcripts_outcome').with;
      const failed = (count: number) =>
        evaluate(outcome?.transcripts_failed, {
          steps: { transcript_batches: { output: { failed: count } } },
        });

      expect(findStep(render().steps, 'init').with?.transcripts_failed).toBe(false);
      expect(namesOf(findStep(steps(), 'dream_transcripts'))).toEqual([
        'transcript_batches',
        'transcripts_outcome',
        'tally_transcripts',
      ]);
      expect(failed(0)).toBe(false);
      expect(failed(2)).toBe(true);
    });

    it('totals only the batches that completed', () => {
      const tally = findStep(steps(), 'tally_transcripts');

      expect(
        JSON.parse(
          engine.parseAndRenderSync(String(tally.foreach), {
            steps: { transcript_batches: { output: { results } } },
          })
        )
      ).toEqual([results[0]]);
    });

    it('leaves the transcripts cursor where it was and reads no more transcripts in the run', () => {
      const checkpoint = findStep(steps(), 'transcripts_checkpoint');
      const { with: pass } = findStep(steps(), 'pass');
      const capped = { transcripts_resume_after: '["s","e"]', transcripts_moved: true };

      expect(
        evaluate(checkpoint.condition, { inputs: {}, variables: { transcripts_failed: true } })
      ).toBe(false);
      expect(
        evaluate(checkpoint.condition, { inputs: {}, variables: { transcripts_failed: false } })
      ).toBe(true);
      expect(
        evaluate(pass?.transcripts_left, { variables: { ...capped, transcripts_failed: true } })
      ).toBe(false);
      expect(
        evaluate(pass?.transcripts_left, { variables: { ...capped, transcripts_failed: false } })
      ).toBe(true);
    });

    it('still reads the memories, then fails the run before it queues the next one', () => {
      const failure = findStep(render().steps, 'transcripts_failure');
      const names = render().steps.map(({ name }: { name: string }) => name);

      expect(namesOf(findStep(render().steps, 'drain')).indexOf('memories')).toBeGreaterThan(
        namesOf(findStep(render().steps, 'drain')).indexOf('transcripts')
      );
      expect(names.indexOf('transcripts_failure')).toBeGreaterThan(names.indexOf('drain'));
      expect(names.indexOf('transcripts_failure')).toBeLessThan(names.indexOf('more_to_read'));
      expect(evaluate(failure.condition, { variables: { transcripts_failed: true } })).toBe(true);
      expect(evaluate(failure.condition, { variables: { transcripts_failed: false } })).toBe(false);
      expect(failure.steps).toEqual([
        expect.objectContaining({
          type: 'workflow.output',
          status: 'failed',
          with: expect.objectContaining({
            memories: '${{ variables.memories_total | default: 0 }}',
            message: expect.stringContaining('session transcripts failed'),
          }),
        }),
      ]);
    });
  });

  it('reports every batch of a dry run in one list', () => {
    const [output] = findStep(render().steps, 'dry_run_result').steps ?? [];

    expect(output.with).toEqual(
      expect.objectContaining({ would_write: '${{ variables.would_write }}' })
    );
  });

  it('checks whether to dream before reading anything or calling a model', () => {
    const { steps } = render();

    expect(steps.map(({ name }: { name: string }) => name)).toEqual([
      'status',
      'paused',
      'saved_cursor',
      'saved_transcripts_cursor',
      'history',
      'init',
      'drain',
      'transcripts_failure',
      'more_to_read',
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
