/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import type {
  ContextEngineDreamingWorkflowTemplateValues,
  ContextEngineMaintenanceWorkflowTemplateValues,
} from '.';
import { CONTEXT_ENGINE_DREAMING_WORKFLOW, CONTEXT_ENGINE_MAINTENANCE_WORKFLOW } from '.';
import { createWorkflowLiquidEngine } from '../../../common/utils/create_workflow_liquid_engine/create_workflow_liquid_engine';
import { convertToWorkflowGraph } from '../../../graph';
import { buildFieldsZodValidator } from '../../../spec/lib/build_fields_zod_validator';
import { normalizeFieldsToJsonSchema } from '../../../spec/lib/field_conversion';
import { WorkflowSchema } from '../../../spec/schema';

interface Step {
  name: string;
  type: string;
  status?: string;
  condition?: string;
  'on-failure'?: { continue?: boolean; retry?: unknown };
  foreach?: string;
  steps?: Step[];
  with?: Record<string, unknown>;
}

const findStep = (steps: Step[], name: string): Step => {
  const step = steps.find((candidate) => candidate.name === name);
  if (!step) {
    throw new Error(`No step named '${name}'`);
  }
  return step;
};

const values: ContextEngineDreamingWorkflowTemplateValues &
  ContextEngineMaintenanceWorkflowTemplateValues = {
  aiIndexId: 'support-cases',
  instanceKey: 'support-cases-0123456789abcdef',
  memoriesIndex: 'ai-index-idx-support-cases',
  intervalMinutes: 90,
  connectorId: 'my-connector',
  instructions: 'Remember what customers "prefer".\nSkip {{ small talk }}.',
  factTypes: [{ type: 'preference' }],
  entityTypes: [{ type: 'customer' }],
  relationshipTypes: [],
  maintenanceIntervalMinutes: 1440,
  maintenanceMode: 'report',
};

const render = (overrides: Partial<ContextEngineMaintenanceWorkflowTemplateValues> = {}) =>
  parse(CONTEXT_ENGINE_MAINTENANCE_WORKFLOW.yamlTemplate({ ...values, ...overrides }));
const steps = (): Step[] => render().steps;
const batchSteps = () =>
  findStep(findStep(steps(), 'review').steps ?? [], 'batches').steps ?? ([] as Step[]);
const engine = createWorkflowLiquidEngine();
const evaluate = (expression: unknown, scope: Record<string, unknown>) =>
  engine.evalValueSync(String(expression).slice(3, -2).trim(), scope);
const renderWith = (
  template: Record<string, unknown> | undefined,
  scope: Record<string, unknown>
) =>
  Object.fromEntries(
    Object.entries(template ?? {}).map(([key, value]) => [
      key,
      typeof value === 'string' && value.startsWith('${{')
        ? evaluate(value, scope)
        : typeof value === 'string'
          ? engine.parseAndRenderSync(value, scope)
          : value,
    ])
  );

const item = {
  id: 'fact-1',
  kind: 'fact',
  type: 'fact.preference',
  title: 'Bob likes aisles',
  content: 'Bob prefers aisle seats.',
  occurrences: 2,
  reasons: ['changed'],
};
const neighbor = { ...item, id: 'fact-2', title: 'Bob wants aisle seats', occurrences: 1 };
const batch = {
  audience: 'open',
  items: [item],
  neighbors: [neighbor],
  about_facts: [],
  relationships: [{ id: 'rel-1', from: 'a', relation: 'knows', to: 'b' }],
};

describe('CONTEXT_ENGINE_MAINTENANCE_WORKFLOW', () => {
  it('is its own workflow on its own schedule, keyed with dreaming so they never overlap', () => {
    const workflow = render();
    const dreaming = parse(CONTEXT_ENGINE_DREAMING_WORKFLOW.yamlTemplate(values));

    expect(workflow.name).toBe('Memory maintenance: support-cases');
    expect(workflow.settings.concurrency).toEqual(dreaming.settings.concurrency);
    expect(workflow.enabled).toBe(false);
    expect(workflow.triggers).toEqual([
      { type: 'scheduled', with: { every: '1440m' } },
      expect.objectContaining({ type: 'manual' }),
    ]);
  });

  it('sets the step size and Liquid limits itself rather than taking the engine defaults', () => {
    expect(render().settings).toEqual(
      expect.objectContaining({
        'max-step-size': '10mb',
        liquid: { parseLimit: 150000, renderLimit: 2000, memoryLimit: 30000000 },
      })
    );
  });

  it('builds as an execution graph, as the workflow engine runs it', () => {
    expect(() => convertToWorkflowGraph(render())).not.toThrow();
  });

  it('writes its settings and the instructions into the consts exactly as given', () => {
    expect(render({ maintenanceMode: 'apply' }).consts).toEqual({
      ai_index_id: 'support-cases',
      connector_id: 'my-connector',
      instructions: values.instructions,
      mode: 'apply',
      conflict_resolution: 'auto',
      max_listed_changes: 1000,
      first_run_since: '1970-01-01T00:00:00.000Z',
    });
    expect(
      render({ maintenanceMode: 'apply', maintenanceConflictResolution: 'review_all' }).consts
    ).toEqual(expect.objectContaining({ mode: 'apply', conflict_resolution: 'review_all' }));
  });

  it('checks the AI index maintains its memory before reading anything or calling a model', () => {
    expect(steps().map(({ name }) => name)).toEqual([
      'status',
      'paused',
      'last_run',
      'resume',
      'cursor',
      'gather',
      'plan_fixes',
      'planned',
      'review',
      'dry_run_result',
      'report_result',
      'apply_fixes',
      'applied',
      'apply',
      'record',
      'output_result',
    ]);
    expect(findStep(steps(), 'status').with).toEqual({
      ai_index_id: '{{ consts.ai_index_id }}',
      source: 'maintenance',
    });
    expect(findStep(steps(), 'paused').steps).toEqual([
      expect.objectContaining({ type: 'workflow.output', status: 'cancelled' }),
    ]);
  });

  it('gathers from where the last successful run stopped, or from the given time', () => {
    const gather = findStep(steps(), 'gather').with;
    const lastOutput = (mode: string) => ({
      output: {
        context: {
          output: {
            mode,
            resume_from: '2026-11-03T00:00:00Z',
            resume_after_id: 'fact-9',
            sweep_after_id: 'entity-4',
          },
        },
      },
    });
    const consts = render().consts;
    const lastRun = { output: { since: '2026-11-01T00:00:00Z' } };
    const withCursor = (scope: Record<string, unknown>) => ({
      ...scope,
      variables: renderWith(findStep(steps(), 'cursor').with, scope),
    });
    const scope = withCursor({
      consts,
      inputs: {},
      steps: { last_run: lastRun, last_output: lastOutput('report') },
    });

    expect(renderWith(gather, scope)).toEqual({
      ai_index_id: 'support-cases',
      since: '2026-11-03T00:00:00Z',
      after_id: 'fact-9',
      sweep_after_id: 'entity-4',
    });
    expect(renderWith(gather, { ...scope, inputs: { since: '2026-10-01T00:00:00Z' } })).toEqual(
      expect.objectContaining({ since: '2026-10-01T00:00:00Z', after_id: '' })
    );
    expect(
      renderWith(gather, withCursor({ consts, inputs: {}, steps: { last_run: lastRun } }))
    ).toEqual(expect.objectContaining({ since: '2026-11-01T00:00:00Z', after_id: '' }));
  });

  it('gathers from the beginning of history on a first run, and since the last run on a later one', () => {
    const gather = findStep(steps(), 'gather').with;
    const consts = render().consts;
    const since = (scope: Record<string, unknown>, overrides: Record<string, unknown> = {}) =>
      renderWith(gather, {
        consts: { ...consts, ...overrides },
        variables: { restart: false },
        ...scope,
      }).since;
    const firstRun = { output: { first_run: true, since: '2026-12-15T00:00:00Z' } };
    const laterRun = { output: { first_run: false, since: '2026-11-01T00:00:00Z' } };

    expect(since({ inputs: {}, steps: { last_run: firstRun } })).toBe('1970-01-01T00:00:00.000Z');
    expect(since({ inputs: {}, steps: { last_run: laterRun } })).toBe('2026-11-01T00:00:00Z');
    expect(
      since(
        { inputs: {}, steps: { last_run: firstRun } },
        { first_run_since: '2026-01-01T00:00:00Z' }
      )
    ).toBe('2026-01-01T00:00:00Z');
    expect(
      since({ inputs: { since: '2026-10-01T00:00:00Z' }, steps: { last_run: firstRun } })
    ).toBe('2026-10-01T00:00:00Z');
  });

  it('starts over when the last successful run had another mode or conflict resolution', () => {
    const gather = findStep(steps(), 'gather').with;
    const scope = {
      consts: render({ maintenanceMode: 'apply' }).consts,
      inputs: {},
      steps: {
        last_run: { output: { since: '2026-11-01T00:00:00Z' } },
        last_output: {
          output: {
            context: {
              output: {
                mode: 'report',
                resume_from: '2026-11-03T00:00:00Z',
                resume_after_id: 'fact-9',
                sweep_after_id: 'entity-4',
              },
            },
          },
        },
      },
    };
    const variables = renderWith(findStep(steps(), 'cursor').with, scope);

    expect(variables).toEqual({ restart: true });
    expect(renderWith(gather, { ...scope, variables })).toEqual({
      ai_index_id: 'support-cases',
      since: '1970-01-01T00:00:00.000Z',
      after_id: '',
      sweep_after_id: '',
    });

    const sliderChangedScope = {
      ...scope,
      consts: render({ maintenanceMode: 'apply', maintenanceConflictResolution: 'auto' }).consts,
      steps: {
        ...scope.steps,
        last_output: {
          output: {
            context: {
              output: {
                mode: 'apply',
                conflict_resolution: 'review_all',
                resume_from: '2026-11-03T00:00:00Z',
                resume_after_id: 'fact-9',
                sweep_after_id: 'entity-4',
              },
            },
          },
        },
      },
    };
    expect(renderWith(findStep(steps(), 'cursor').with, sliderChangedScope)).toEqual({
      restart: true,
    });
  });

  it('plans each batch from the model, retrying the model, and adds the plans up', () => {
    const batchStepList = batchSteps();

    expect(batchStepList.map(({ name }) => name)).toEqual(['maintain', 'plan_batch', 'tally']);
    expect(findStep(batchStepList, 'maintain')['on-failure']).toEqual({
      retry: { 'max-attempts': 2, delay: '30s' },
    });
    const planBatch = findStep(batchStepList, 'plan_batch').with;
    expect(planBatch).toEqual({
      ai_index_id: '{{ consts.ai_index_id }}',
      batch: '${{ foreach.item }}',
      changes: '${{ steps.maintain.output.content }}',
      plan_only: true,
      planned_ids:
        "${{ variables.changes | concat: variables.needs_review | concat: variables.model_changes | concat: variables.model_needs_review | map: 'id' }}",
      conflict_resolution: '${{ inputs.conflict_resolution }}',
      conflict_policy: '${{ inputs.conflict_policy }}',
      min_confidence: '${{ inputs.min_confidence }}',
      on_tie: '${{ inputs.on_tie }}',
    });
    expect(
      renderWith(
        { planned_ids: planBatch?.planned_ids },
        {
          variables: {
            changes: [{ id: 'fact-2', change: 'superseded', reason: 'Same' }],
            needs_review: [{ id: 'fact-3', change: 'needs_review', reason: 'Edited' }],
          },
        }
      )
    ).toEqual({ planned_ids: ['fact-2', 'fact-3'] });

    const change = { id: 'fact-2', change: 'superseded', reason: 'Same' };
    const reviewItem = {
      kind: 'conflict',
      ids: ['fact-3', 'fact-4'],
      trigger: 'policy',
      reason: 'r',
    };
    const plan = { batch, changes: { merges: [] } };
    const heldBack = { reason: 'Too many', changes: [change] };
    expect(
      renderWith(findStep(batchStepList, 'tally').with, {
        consts: render().consts,
        variables: {
          plans: [],
          model_written: 1,
          model_changes: [],
          model_needs_review: [],
          model_review_items: [],
          model_removals: 2,
          model_rejected: [],
          held_back: [],
        },
        steps: {
          plan_batch: {
            output: {
              plans: [plan],
              written: 1,
              changes: [change],
              needs_review: [],
              review_items: [reviewItem],
              rejected: [{ item: 'x', reason: 'y' }],
              held_back: [heldBack],
              removals: 1,
            },
          },
        },
      })
    ).toEqual({
      plans: [plan],
      model_written: 2,
      model_changes: [change],
      model_needs_review: [],
      model_review_items: [reviewItem],
      model_removals: 3,
      model_rejected: [{ item: 'x', reason: 'y' }],
      held_back: [heldBack],
    });

    expect(
      renderWith(findStep(batchStepList, 'tally').with, {
        consts: { ...render().consts, max_listed_changes: 2 },
        variables: {
          plans: [],
          model_written: 0,
          model_changes: [],
          model_needs_review: [],
          model_review_items: [reviewItem, reviewItem],
          model_removals: 0,
          model_rejected: [],
          held_back: [],
        },
        steps: {
          plan_batch: {
            output: {
              plans: [],
              written: 0,
              changes: [],
              needs_review: [],
              review_items: [reviewItem],
              rejected: [],
              held_back: [],
              removals: 0,
            },
          },
        },
      }).model_review_items
    ).toHaveLength(2);
  });

  it('starts the model tally at nothing, apart from the fixes and what gather held back', () => {
    const heldBack = { reason: 'Too many stale items', changes: [] };

    expect(
      renderWith(findStep(steps(), 'planned').with, {
        steps: {
          gather: { output: { needs_review: [], review_items: [], held_back: [heldBack] } },
          plan_fixes: { output: { written: 1, changes: [], rejected: [] } },
        },
      })
    ).toEqual({
      plans: [],
      written: 1,
      changes: [],
      needs_review: [],
      review_items: [],
      rejected: [],
      held_back: [heldBack],
      model_written: 0,
      model_changes: [],
      model_needs_review: [],
      model_review_items: [],
      model_removals: 0,
      model_rejected: [],
    });
  });

  it('reviews again the items the last successful run held back', () => {
    expect(
      renderWith(findStep(steps(), 'gather').with, {
        consts: render().consts,
        inputs: {},
        variables: { restart: false },
        steps: {
          last_run: { output: { since: '2026-11-01T00:00:00Z' } },
          last_output: { output: { context: { output: { held_back_ids: ['fact-3'] } } } },
        },
      })
    ).toEqual(expect.objectContaining({ retry_ids: ['fact-3'] }));
  });

  it('shows the model the batch, the instructions and the rules', () => {
    const rendered = engine.parseAndRenderSync(
      String(findStep(batchSteps(), 'maintain').with?.prompt),
      { consts: render().consts, foreach: { item: batch } }
    );

    expect(rendered).toContain(`INSTRUCTIONS:\n\n${values.instructions}\n`);
    expect(rendered).toContain(`ITEMS (one per line):\n${JSON.stringify(item)}\n`);
    expect(rendered).toContain(
      `NEIGHBORS (one per line, none when empty):\n${JSON.stringify(neighbor)}\n`
    );
    expect(rendered).toContain('FACTS ABOUT (one per line, none when empty):\n\n');
    expect(rendered).toContain(
      `RELATIONSHIPS (one per line, none when empty):\n${JSON.stringify(batch.relationships[0])}`
    );
    expect(rendered).toContain(
      'person_edited true was edited by a person: never absorb it in merges'
    );
    expect(rendered).toContain(
      'access_patterns show how to query an item. Use them to tell items apart, but never put them in a title or content: maintenance keeps them.'
    );
    expect(rendered).toContain(
      'An item with lost_source_ids can only be rewritten or summarized: never merge it or name it in a contradiction.'
    );
    expect(rendered).toContain(
      'when they still state all of it, give its content unchanged, so the lost memories are let go.'
    );
    expect(rendered).toContain(
      'An entity with lost_source_ids lost some of the memories it came from: sum up its FACTS ABOUT and remaining_memories only, not its own content.'
    );
  });

  it('asks the model for each kind of change, every list required so a batch with nothing to change still answers', () => {
    const { schema } = findStep(batchSteps(), 'maintain').with as {
      schema: { properties: Record<string, unknown>; required: string[] };
    };
    const kinds = ['merges', 'contradictions', 'rewrites', 'summaries', 'relationships'];

    expect(Object.keys(schema.properties)).toEqual(kinds);
    expect(schema.required).toEqual(kinds);
  });

  it('ends a dry run cancelled and a report successful with its cursors, writing nothing', () => {
    const dryRun = findStep(steps(), 'dry_run_result');
    const report = findStep(steps(), 'report_result');

    expect(dryRun.condition).toBe('${{ inputs.dry_run == true }}');
    expect(dryRun.steps?.map(({ type, status }) => [type, status])).toEqual([
      ['context-engine.recordMaintenanceRun', undefined],
      ['workflow.output', 'cancelled'],
    ]);
    expect(findStep(dryRun.steps ?? [], 'record_dry_run').with?.mode).toBe('dry_run');
    expect(findStep(dryRun.steps ?? [], 'dry_run_output').with).not.toHaveProperty('resume_from');

    expect(evaluate(report.condition, { consts: render().consts })).toBe(true);
    expect(
      evaluate(report.condition, { consts: render({ maintenanceMode: 'apply' }).consts })
    ).toBe(false);
    expect(report.steps?.map(({ type, status }) => [type, status])).toEqual([
      ['context-engine.recordMaintenanceRun', undefined],
      ['workflow.output', undefined],
    ]);
    expect(findStep(report.steps ?? [], 'report_output').with).toEqual(
      expect.objectContaining({
        resume_from: '{{ steps.gather.output.resume_from }}',
        resume_after_id: '{{ steps.gather.output.resume_after_id }}',
        sweep_after_id: '{{ steps.gather.output.sweep_after_id }}',
      })
    );
  });

  it('outputs its mode and saved conflict resolution across dry_run, report, and apply', () => {
    const dryRun = findStep(findStep(steps(), 'dry_run_result').steps ?? [], 'dry_run_output');
    const report = findStep(findStep(steps(), 'report_result').steps ?? [], 'report_output');
    const outputResult = findStep(steps(), 'output_result');

    expect(dryRun.with?.mode).toBe('dry_run');
    expect(dryRun.with?.conflict_resolution).toBe('{{ consts.conflict_resolution }}');
    expect(report.with?.mode).toBe('report');
    expect(report.with?.conflict_resolution).toBe('{{ consts.conflict_resolution }}');
    expect(outputResult.with?.mode).toBe('apply');
    expect(outputResult.with?.conflict_resolution).toBe('{{ consts.conflict_resolution }}');
  });

  it('applies the fixes and each plan, then records the run and outputs its cursors', () => {
    const apply = findStep(steps(), 'apply');
    const plans = findStep(apply.steps ?? [], 'plans');

    expect(findStep(steps(), 'apply_fixes').with).toEqual({
      ai_index_id: '{{ consts.ai_index_id }}',
      fixes: '${{ steps.gather.output.fixes }}',
    });
    expect(plans.foreach).toBe('${{ variables.plans }}');
    expect(findStep(plans.steps ?? [], 'apply_batch').with).toEqual({
      ai_index_id: '{{ consts.ai_index_id }}',
      batch: '${{ foreach.item.batch }}',
      changes: '${{ foreach.item.changes }}',
      conflict_resolution: '${{ inputs.conflict_resolution }}',
      conflict_policy: '${{ inputs.conflict_policy }}',
      min_confidence: '${{ inputs.min_confidence }}',
      on_tie: '${{ inputs.on_tie }}',
    });
    const planRejection = { item: 'merge into fact-1', reason: 'fact-2 is already changed' };
    const applyRejection = { item: 'summary of entity-1', reason: 'entity-1 changed' };
    expect(
      renderWith(findStep(plans.steps ?? [], 'tally_applied').with, {
        consts: render().consts,
        foreach: { item: { batch, changes: { merges: [] }, rejected: [planRejection] } },
        variables: { written: 0, changes: [], needs_review: [], review_items: [], rejected: [] },
        steps: {
          apply_batch: {
            output: {
              written: 0,
              changes: [],
              needs_review: [],
              review_items: [],
              rejected: [applyRejection],
            },
          },
        },
      })
    ).toEqual(expect.objectContaining({ rejected: [planRejection, applyRejection] }));
    expect(
      renderWith(findStep(plans.steps ?? [], 'tally_applied').with, {
        consts: { ...render().consts, max_listed_changes: 2 },
        foreach: { item: { batch, changes: { merges: [] }, rejected: [] } },
        variables: {
          model_written: 0,
          model_changes: [],
          model_needs_review: [],
          model_review_items: [
            { kind: 'conflict', ids: ['fact-1', 'fact-2'], trigger: 'policy', reason: 'r' },
            { kind: 'conflict', ids: ['fact-3', 'fact-4'], trigger: 'policy', reason: 'r' },
          ],
          rejected: [],
        },
        steps: {
          apply_batch: {
            output: {
              written: 0,
              changes: [],
              needs_review: [],
              review_items: [
                { kind: 'conflict', ids: ['fact-5', 'fact-6'], trigger: 'policy', reason: 'r' },
              ],
              rejected: [],
            },
          },
        },
      }).model_review_items
    ).toHaveLength(2);
    expect(findStep(steps(), 'record').with?.mode).toBe('apply');
    expect(findStep(steps(), 'output_result').with).toEqual(
      expect.objectContaining({
        changes: '${{ steps.record.output.changes }}',
        review_items: '${{ steps.record.output.review_items }}',
        held_back_ids: '${{ steps.record.output.held_back_ids }}',
        sweep_after_id: '{{ steps.gather.output.sweep_after_id }}',
      })
    );
  });

  it('passes workflow.output runtime validation with object arrays for changes and review_items', () => {
    const parsed = WorkflowSchema.parse(render());
    const validator = buildFieldsZodValidator(normalizeFieldsToJsonSchema(parsed.outputs));
    const result = validator.safeParse({
      mode: 'apply',
      conflict_resolution: 'balanced',
      reviewed: 10,
      written: 2,
      merged: 1,
      superseded: 1,
      rewritten: 0,
      summarized: 0,
      tombstoned: 0,
      needs_review: 2,
      rejected: 0,
      changes: [{ id: 'fact-1', change: 'needs_review', reason: 'They conflict' }],
      review_items: [
        {
          kind: 'conflict',
          ids: ['fact-1', 'fact-2'],
          trigger: 'policy',
          confidence: 'high',
          reason: 'They conflict',
          proposed: { winner_id: 'fact-1', loser_ids: ['fact-2'] },
        },
      ],
      resume_from: '',
      resume_after_id: '',
      sweep_after_id: 'fact-10',
    });

    expect(result.success).toBe(true);
  });

  it('applies none of the model changes when they would remove more items than one run may', () => {
    const { condition } = findStep(steps(), 'apply');
    const scope = (modelRemovals: number) => ({
      variables: { plans: [{}], model_removals: modelRemovals },
      steps: { gather: { output: { max_model_removals: 3 } } },
    });

    expect(evaluate(condition, scope(3))).toBe(true);
    expect(evaluate(condition, scope(4))).toBe(false);
    expect(evaluate(condition, { ...scope(0), variables: { plans: [], model_removals: 0 } })).toBe(
      false
    );
  });

  it('keeps the planned model rejections unless the apply loop replays them', () => {
    const fixRejection = { item: 'fix f-1', reason: 'gone' };
    const modelRejection = { item: 'merge f-2', reason: 'bad' };
    const scope = {
      variables: { rejected: [], model_rejected: [modelRejection] },
      steps: { apply_fixes: { output: { rejected: [fixRejection] } } },
    };

    expect(renderWith(findStep(steps(), 'applied').with, scope).rejected).toEqual([
      fixRejection,
      modelRejection,
    ]);
    expect(
      renderWith(findStep(findStep(steps(), 'apply').steps ?? [], 'applying').with, scope).rejected
    ).toEqual([fixRejection]);
    expect(
      renderWith(findStep(findStep(steps(), 'report_result').steps ?? [], 'record_report').with, {
        ...scope,
        variables: { rejected: [fixRejection], model_rejected: [modelRejection] },
      }).rejected
    ).toEqual([fixRejection, modelRejection]);
  });

  it('tallies the applied model changes afresh, apart from the fixes', () => {
    const apply = findStep(steps(), 'apply');
    const change = { id: 'fact-2', change: 'superseded', reason: 'Same' };

    expect(findStep(apply.steps ?? [], 'applying').with).toEqual({
      model_written: 0,
      model_changes: [],
      model_needs_review: [],
      model_review_items: [],
      rejected: '${{ steps.apply_fixes.output.rejected }}',
    });
    expect(
      renderWith(findStep(findStep(apply.steps ?? [], 'plans').steps ?? [], 'tally_applied').with, {
        variables: {
          model_written: 0,
          model_changes: [],
          model_needs_review: [],
          model_review_items: [],
          rejected: [],
          held_back: [],
        },
        steps: {
          apply_batch: {
            output: {
              written: 2,
              changes: [change],
              needs_review: [],
              review_items: [],
              rejected: [],
              held_back: [],
            },
          },
        },
      })
    ).toEqual({
      model_written: 2,
      model_changes: [change],
      model_needs_review: [],
      model_review_items: [],
      rejected: [],
      held_back: [],
    });
  });

  it('hands the record step everything it needs to hold back the model changes', () => {
    const recordSteps = [
      findStep(steps(), 'record'),
      findStep(findStep(steps(), 'report_result').steps ?? [], 'record_report'),
      findStep(findStep(steps(), 'dry_run_result').steps ?? [], 'record_dry_run'),
    ];

    for (const { with: inputs } of recordSteps) {
      expect(inputs).toEqual(
        expect.objectContaining({
          model_written: '${{ variables.model_written }}',
          model_changes: '${{ variables.model_changes }}',
          model_needs_review: '${{ variables.model_needs_review }}',
          review_items: '${{ variables.review_items }}',
          model_review_items: '${{ variables.model_review_items }}',
          model_removals: '${{ variables.model_removals }}',
          max_model_removals: '${{ steps.gather.output.max_model_removals }}',
          held_back: '${{ variables.held_back }}',
          retried: '${{ steps.gather.output.retried }}',
          retry_next: '${{ steps.gather.output.retry_next }}',
        })
      );
    }
  });
});
