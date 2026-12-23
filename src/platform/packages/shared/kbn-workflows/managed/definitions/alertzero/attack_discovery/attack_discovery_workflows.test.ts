/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import { z } from '@kbn/zod/v4';
import {
  ALERTZERO_ACTION_HANDOFF_TO_FORENSICS_WORKFLOW,
  ALERTZERO_ACTION_HANDOFF_TO_FORENSICS_WORKFLOW_ID,
  ALERTZERO_ACTION_WORKFLOW_IDS,
  ALERTZERO_ATTACK_DISCOVERY_ATTACH_WORKFLOW,
  ALERTZERO_ATTACK_DISCOVERY_ATTACH_WORKFLOW_ID,
  ALERTZERO_ATTACK_DISCOVERY_BATCHED_GENERATION_WORKFLOW,
  ALERTZERO_ATTACK_DISCOVERY_FP_TP_ANALYSIS_WORKFLOW,
  ALERTZERO_ATTACK_DISCOVERY_FP_TP_ANALYSIS_WORKFLOW_ID,
  ALERTZERO_ATTACK_DISCOVERY_REVIEW_WORKFLOW,
  ALERTZERO_ATTACK_DISCOVERY_REVIEW_WORKFLOW_ID,
  ALERTZERO_ATTACK_DISCOVERY_WORKER_WORKFLOW,
  ALERTZERO_ATTACK_DISCOVERY_WORKER_WORKFLOW_ID,
  ALERTZERO_ATTACK_DISCOVERY_WORKFLOW_IDS,
  ALERTZERO_CREATE_PROPOSAL_WORKFLOW_ID,
  ALERTZERO_JOURNAL_NOTE_WORKFLOW,
  ALERTZERO_JOURNAL_NOTE_WORKFLOW_ID,
  ALERTZERO_WORKER_FLOOR_ATTACK_DISCOVERY_WORKFLOW,
} from '..';
import { createWorkflowLiquidEngine } from '../../../../common/utils';
import { convertToWorkflowGraph } from '../../../../graph';
import {
  type ConcurrencySettings,
  DEFAULT_PARALLEL_MAX_FAN_OUT,
  type ParallelConcurrencyObject,
  WorkflowSchema,
  type WorkflowYaml,
} from '../../../../spec/schema';

/**
 * Verdicts the review workflow may apply. Each one must have a dedicated switch
 * case, so a verdict never falls through to the default arm.
 *
 * The analysis workflow returns only the first three. `failed` is an execution
 * state the review derives when the analysis produced no payload at all, which is
 * why it is a case here and not an output there.
 */
const VERDICTS = ['false_positive', 'true_positive', 'inconclusive', 'failed'] as const;

// These two interfaces describe the raw `parse(yaml)` tree, not the schema's output.
// `WorkflowSchema.parse` cannot stand in for them: every construct that nests steps
// types its children as `z.array(BaseStepSchema)` — `ForEachStepSchema` (schema.ts
// line 521), `SwitchCaseSchema` (596), `IfStepConfigSchema` (648, 649) and
// `ParallelStepConfigSchema` (775) — and `BaseStepSchema` (72) declares only `name`,
// `type`, `if` and `max-step-size`. Zod strips unknown keys, so `with`, `timeout`,
// `mode`, `foreach`, `expression` and `concurrency` are all dropped from any nested
// step. Assertions on `run_review`'s `with.inputs`, or on anything inside a `switch`
// case, would then read `undefined` and the negative ones would pass vacuously.
// Field shapes that the schema does define are imported rather than redeclared.
interface YamlStep {
  name: string;
  type: string;
  if?: string;
  timeout?: string;
  mode?: string;
  foreach?: string;
  expression?: string;
  /** The status a `workflow.output` step ends the run with. */
  status?: string;
  concurrency?: ParallelConcurrencyObject;
  with?: Record<string, unknown>;
  steps?: YamlStep[];
  else?: YamlStep[];
  cases?: Array<{ match: string; steps: YamlStep[] }>;
  default?: YamlStep[];
  'on-failure'?: {
    continue?: boolean;
    fallback?: YamlStep[];
    retry?: { 'max-attempts'?: number; delay?: string };
  };
}

interface YamlWorkflow {
  steps: YamlStep[];
  consts?: Record<string, unknown>;
  outputs?: Array<{ name: string; type?: string }>;
  settings?: { concurrency?: ConcurrencySettings; timeout?: string };
  triggers?: Array<{
    type: string;
    inputs?: {
      properties?: Record<
        string,
        {
          type?: string;
          maxLength?: number;
          minimum?: number;
          maximum?: number;
          default?: unknown;
          enum?: string[];
          properties?: Record<string, unknown>;
          additionalProperties?: boolean;
        }
      >;
      required?: string[];
    };
  }>;
}

const flatten = (steps: YamlStep[]): YamlStep[] =>
  steps.flatMap((step) => [
    step,
    ...flatten(step.steps ?? []),
    ...flatten(step.else ?? []),
    ...flatten(step.default ?? []),
    ...(step.cases ?? []).flatMap((c) => flatten(c.steps)),
    ...flatten(step['on-failure']?.fallback ?? []),
  ]);

const worker = parse(ALERTZERO_ATTACK_DISCOVERY_WORKER_WORKFLOW.yaml) as YamlWorkflow;
const review = parse(ALERTZERO_ATTACK_DISCOVERY_REVIEW_WORKFLOW.yaml) as YamlWorkflow;

// The action the review escalates to. Its declared input shape and approval policy
// are half of a contract the review holds the other half of, so both are read from
// the action itself rather than restated here.
const forensicsAction = parse(ALERTZERO_ACTION_HANDOFF_TO_FORENSICS_WORKFLOW.yaml) as YamlWorkflow;
const journalNote = parse(ALERTZERO_JOURNAL_NOTE_WORKFLOW.yaml) as YamlWorkflow;
const forensicsMetadata = (forensicsAction.consts?.actionMetadata ?? {}) as {
  approvalPolicy?: string;
  reversible?: boolean;
};

// The Watch Floor worker is a template, so it has to be rendered before parsing.
const floor = parse(
  ALERTZERO_WORKER_FLOOR_ATTACK_DISCOVERY_WORKFLOW.yamlTemplate({
    autonomyLevel: 'manual',
    scheduleInterval: '24h',
    settingsVersion: 1,
  })
) as YamlWorkflow;

const workerSteps = flatten(worker.steps);
const reviewSteps = flatten(review.steps);
const floorSteps = flatten(floor.steps);
const journalNoteSteps = flatten(journalNote.steps);
const forensicsSteps = flatten(forensicsAction.steps);
const reviewStepNames = reviewSteps.map((step) => step.name);
const workerStepNames = workerSteps.map((step) => step.name);

const stepIn = (steps: YamlStep[], name: string) => steps.find((step) => step.name === name);

const asInputs = (step: YamlStep | undefined): Record<string, string> =>
  (step?.with?.inputs ?? {}) as Record<string, string>;

const asWith = (step: YamlStep | undefined): Record<string, string> =>
  (step?.with ?? {}) as Record<string, string>;

// Every reference to the Investigation resolves through the derived id rather than
// through the create's output: on a re-review the create 409s and emits nothing.
const derivedInvestigationId = '{{ steps.resolve_investigation_id.output.investigation_id }}';
const journalWorkflowId = ALERTZERO_JOURNAL_NOTE_WORKFLOW_ID;

const journalExecutes = (steps: YamlStep[]) =>
  steps.filter(
    (step) => step.type === 'workflow.execute' && step.with?.['workflow-id'] === journalWorkflowId
  );

// Two persisted Attack Discovery ids. `kibana.alert.uuid` is the SHA-256 hex the
// ad-hoc write path ids each attack by, so these are real digests written out
// literally: `crypto` is a Node builtin this browser-safe package cannot import.
const AN_ATTACK_ID = '50e2f8aef56286bd953f8e0e1f72b9ddc9c454244a5623bf812a1657b6e82e40';
const ANOTHER_ATTACK_ID = 'c62d0bf382e6ce929360081730e6353d0e528ca3580b16892854fe4375a0486f';

// The shape of `decidedBy.username` for a Worker's serverless (UIAM) service account.
const SERVICE_ACCOUNT_USERNAME = 'pEu97WGgSCeNATpE0h-Y-A';

// Renders the derivation exactly as the engine will, so the assertions read the
// value a real execution produces rather than the template source.
const renderInvestigationId = (attackDiscoveryId: string): Promise<string> =>
  createWorkflowLiquidEngine().parseAndRender(
    asWith(stepIn(reviewSteps, 'resolve_investigation_id')).investigation_id,
    { inputs: { attack_discovery_id: attackDiscoveryId } }
  );

const IMPACT_ENTITIES = [
  { id: 'host:web-01-id', name: 'web-01', type: 'host' },
  { id: 'user:alice@web-01-id@local', name: 'alice@web-01', type: 'user' },
  { id: 'host:unnamed-id', type: 'host' },
];

// Shared by the review's and the attach's impact notes. Same engine options a run uses.
const IMPACT_FIXTURE = {
  collected: { output: { entities: IMPACT_ENTITIES, total: 3, truncated: false } },
  entities: IMPACT_ENTITIES,
  liquid: createWorkflowLiquidEngine({ strictFilters: true, strictVariables: false }),
};

describe('Attack Discovery worker chain', () => {
  it.each([
    [
      'worker',
      ALERTZERO_ATTACK_DISCOVERY_WORKER_WORKFLOW,
      ALERTZERO_ATTACK_DISCOVERY_WORKER_WORKFLOW_ID,
    ],
    [
      'review',
      ALERTZERO_ATTACK_DISCOVERY_REVIEW_WORKFLOW,
      ALERTZERO_ATTACK_DISCOVERY_REVIEW_WORKFLOW_ID,
    ],
    ['journal note', ALERTZERO_JOURNAL_NOTE_WORKFLOW, ALERTZERO_JOURNAL_NOTE_WORKFLOW_ID],
  ])('registers the %s under its expected id', (_name, workflow, id) => {
    expect(workflow.id).toBe(id);
  });

  // Managed install only runs lightweight validation, where `steps` is
  // `z.array(z.unknown())`, so an authoring error in these files would otherwise
  // surface at execution time rather than in CI. This is the assertion that catches it.
  it.each([
    ['worker', ALERTZERO_ATTACK_DISCOVERY_WORKER_WORKFLOW.yaml],
    ['review', ALERTZERO_ATTACK_DISCOVERY_REVIEW_WORKFLOW.yaml],
    ['attach', ALERTZERO_ATTACK_DISCOVERY_ATTACH_WORKFLOW.yaml],
    ['journal note', ALERTZERO_JOURNAL_NOTE_WORKFLOW.yaml],
    ['forensics handoff', ALERTZERO_ACTION_HANDOFF_TO_FORENSICS_WORKFLOW.yaml],
    [
      'floor worker',
      ALERTZERO_WORKER_FLOOR_ATTACK_DISCOVERY_WORKFLOW.yamlTemplate({
        autonomyLevel: 'manual',
        scheduleInterval: '24h',
        settingsVersion: 1,
      }),
    ],
  ])('%s passes strict workflow schema validation', (_name, yaml) => {
    const result = WorkflowSchema.safeParse(parse(yaml));

    expect(result.success ? null : result.error.issues).toBeNull();
  });

  describe('Watch Floor worker dispatch', () => {
    const dispatch = stepIn(floorSteps, 'run_attack_discovery');

    it('replaces the console stub', () => {
      expect(floorSteps.map((step) => step.type)).not.toContain('console');
    });

    it('dispatches to the Attack Discovery worker', () => {
      expect(dispatch?.with?.['workflow-id']).toBe(ALERTZERO_ATTACK_DISCOVERY_WORKER_WORKFLOW_ID);
    });

    // Only the sync strategy propagates the child's failure. With executeAsync the
    // worker run would report success while generation had failed, which #19276
    // explicitly forbids.
    it('dispatches with workflow.execute', () => {
      expect(dispatch?.type).toBe('workflow.execute');
    });

    it('does not dispatch with workflow.executeAsync', () => {
      expect(floorSteps.map((step) => step.type)).not.toContain('workflow.executeAsync');
    });

    it('leaves dispatch failure propagation alone', () => {
      expect(dispatch?.['on-failure']).toBeUndefined();
    });

    // #19276 names autonomy, settings version and the schedule interval. The interval
    // string is traceability on the runner; the alert cap derived from it is forwarded
    // separately. Dropping either would be easy and would silently break the contract.
    it.each([
      ['autonomy', 'consts.worker_settings.autonomy'],
      ['settings_version', 'consts.worker_settings.settingsVersion'],
      ['schedule_interval', 'consts.worker_settings.scheduleInterval'],
      ['max_alerts', 'consts.worker_settings.maxAlerts'],
    ])('forwards the %s worker setting', (input, reference) => {
      expect(asInputs(dispatch)[input]).toContain(reference);
    });

    it.each([
      ['autonomy', '${{ consts.worker_settings.autonomy }}'],
      ['schedule_interval', '${{ consts.worker_settings.scheduleInterval }}'],
      ['max_alerts', '${{ consts.worker_settings.maxAlerts }}'],
    ])('forwards %s with a type-preserving template', (input, template) => {
      expect(asInputs(dispatch)[input]).toBe(template);
    });

    it('keeps the scheduled trigger and adds no second scheduler', () => {
      expect((floor.triggers ?? []).map((trigger) => trigger.type)).toEqual(['scheduled']);
    });

    // Workflow-level concurrency must be an object: unlike a `parallel` step's
    // `concurrency`, ConcurrencySettingsSchema does not accept a bare number.
    it('cancels overlapping scheduled floor runs in progress', () => {
      expect(floor.settings?.concurrency?.strategy).toBe('cancel-in-progress');
    });

    it('limits overlapping scheduled floor runs to one', () => {
      expect(floor.settings?.concurrency?.max).toBe(1);
    });
  });

  // The worker is installed globally but executes per space. Concurrency is always
  // checked within a single space, so the space in the key is for readability rather
  // than isolation. `workflow.spaceId` comes from the execution document and is
  // resolvable in a concurrency key, unlike templated `inputs.*`, which are evaluated
  // after the key.
  it('scopes the global worker concurrency key to the space', () => {
    expect(worker.settings?.concurrency?.key).toContain('{{ workflow.spaceId }}');
  });

  it('cancels overlapping global runner runs in progress', () => {
    expect(worker.settings?.concurrency?.strategy).toBe('cancel-in-progress');
  });

  it('limits overlapping global worker runs to one', () => {
    expect(worker.settings?.concurrency?.max).toBe(1);
  });

  describe('generation step', () => {
    const run = stepIn(workerSteps, 'run_generation');

    it('delegates generation with workflow.execute', () => {
      expect(run?.type).toBe('workflow.execute');
    });

    it('delegates generation to the batched sub-workflow', () => {
      expect(run?.with?.['workflow-id']).toBe(
        'system-security-attack-discovery-batched-generation'
      );
    });

    // `workflow.execute`, not `executeAsync`: the fan-out below needs the
    // discoveries inline, and a child failure must fail this run.
    it('waits for the child rather than firing it off', () => {
      expect(run?.type).not.toBe('workflow.executeAsync');
    });

    // The child runs N pipelines, each with its own 30m branch-timeout, so this
    // bounds the whole batched run rather than a single pipeline's 30m budget.
    // 12h covers a slow 10k scan (about 8h20m) and still returns before the next
    // 24h schedule, so the review fan-out can run.
    it('sets a step timeout that bounds the whole batched child', () => {
      expect(run?.timeout).toBe('12h');
    });

    it('caps retrieval at the prorated alert count, defaulting to a full day', () => {
      expect(asInputs(run).max_alerts).toBe('${{ inputs.max_alerts | default: 10000 }}');
    });

    it('looks back over the schedule interval', () => {
      expect(asInputs(run).lookback).toBe('{{ inputs.schedule_interval }}');
    });

    describe('optional batch_size', () => {
      const manual = worker.triggers?.find((trigger) => trigger.type === 'manual');
      const batchSizeInput = manual?.inputs?.properties?.batch_size;
      const forwarded = (inputs: Record<string, unknown>): unknown =>
        createWorkflowLiquidEngine().evalValueSync(
          String(asInputs(run).batch_size)
            .replace(/^\$?\{\{/, '')
            .replace(/\}\}$/, '')
            .trim(),
          { inputs }
        );

      it('accepts batch_size on the runner within the same bounds as the child', () => {
        expect({
          type: batchSizeInput?.type,
          minimum: batchSizeInput?.minimum,
          maximum: batchSizeInput?.maximum,
        }).toEqual({ type: 'integer', minimum: 50, maximum: 1000 });
      });

      it('does not require batch_size', () => {
        expect(manual?.inputs?.required).not.toContain('batch_size');
      });

      it('has no default of its own, so the child default applies when unset', () => {
        expect(batchSizeInput?.default).toBeUndefined();
      });

      it('forwards a set batch_size to the child unchanged', () => {
        expect(forwarded({ schedule_interval: '1h', batch_size: 50 })).toBe(50);
      });

      it('forwards nothing when batch_size is unset', () => {
        expect(forwarded({ schedule_interval: '1h' })).toBeUndefined();
      });
    });

    it('reads one minute past the lookback so a tick covers the seam', () => {
      const generation = parse(
        ALERTZERO_ATTACK_DISCOVERY_BATCHED_GENERATION_WORKFLOW.yaml
      ) as YamlWorkflow;
      const retrieve = stepIn(flatten(generation.steps), 'retrieve_alert_ids');
      expect(retrieve?.with?.query).toContain('NOW() - {{ inputs.lookback }} - 1m');
    });

    it('requires the schedule interval so a hand run cannot omit the lookback', () => {
      const manual = worker.triggers?.find((trigger) => trigger.type === 'manual');
      expect(manual?.inputs?.required).toContain('schedule_interval');
    });

    it('leaves failure propagation alone so a failed generation fails the run', () => {
      expect(run?.['on-failure']).toBeUndefined();
    });
  });

  // The batched child runs `settled`, so a failed batch is a gap and the child still completes.
  // Without a verdict here, a run where every batch failed ends `completed` with no attacks:
  // the Worker stays `ok` and the failed-scan callout, which reads failed executions, stays empty.
  describe('run verdict', () => {
    const VERDICT_STEP_TYPE = 'alertzero.resolveWorkerRunVerdict';
    const names = worker.steps.map((step) => step.name);
    const verdict = stepIn(workerSteps, 'resolve_run_verdict');
    const failed = stepIn(workerSteps, 'emit_failed_result');
    const completed = stepIn(workerSteps, 'emit_result');

    it('resolves the verdict with the shared step', () => {
      expect(verdict?.type).toBe(VERDICT_STEP_TYPE);
    });

    it('resolves it after every review and attach has dispatched, so a failed run still hands on what it found', () => {
      expect(names.indexOf('resolve_run_verdict')).toBeGreaterThan(
        names.indexOf('run_attach_batches')
      );
      expect(names.indexOf('resolve_run_verdict')).toBeLessThan(
        names.indexOf('report_run_completed')
      );
    });

    it('never fails the run itself: no verdict means the run ends as it did before', () => {
      expect(verdict?.['on-failure']).toEqual({ continue: true });
    });

    it.each([
      ['items_total', '${{ steps.run_generation.output.batches_total | default: 0 }}'],
      ['items_failed', '${{ steps.run_generation.output.batches_failed | default: 0 }}'],
      ['results_produced', '${{ steps.resolve_fanout.output.attack_count | default: 0 }}'],
      ['item_label', 'generation batches'],
      // The Worker and runner executions carry only the failure message, and the per-batch errors
      // are in the batched child's output, so the message has to name it.
      [
        'where_to_look',
        'the batch_errors output of the Attack Discovery Batched Generation execution',
      ],
    ])('feeds %s to the verdict', (field, expected) => {
      expect(verdict?.with?.[field]).toBe(expected);
    });

    it('does not fail the run for a partial result', () => {
      expect(verdict?.with?.fail_on_partial).not.toBe(true);
    });

    it('ends the run as failed when the verdict says so', () => {
      expect(failed?.type).toBe('workflow.output');
      expect(failed?.status).toBe('failed');
      expect(failed?.if).toBe('${{ steps.resolve_run_verdict.output.should_fail == true }}');
      expect(asWith(failed).message).toBe('{{ steps.resolve_run_verdict.output.message }}');
    });

    // The engine evaluates the condition as the Liquid expression between `${{` and `}}`. A verdict
    // that never resolved leaves no output, which must read as "do not fail" so the run ends as before.
    it.each([
      ['should_fail is true', { output: { should_fail: true } }, true],
      ['should_fail is false', { output: { should_fail: false } }, false],
      ['the verdict step errored and left no output', { error: { message: 'x' } }, false],
    ])('runs the failed output only when it should: %s', (_name, step, expected) => {
      const condition = String(failed?.if)
        .replace(/^\$\{\{/, '')
        .replace(/\}\}$/, '')
        .trim();

      expect(
        createWorkflowLiquidEngine({ strictFilters: true, strictVariables: false }).evalValueSync(
          condition,
          { steps: { resolve_run_verdict: step } }
        )
      ).toBe(expected);
    });

    it('places the failed output immediately before the completed one', () => {
      expect(names.slice(-2)).toEqual(['emit_failed_result', 'emit_result']);
    });

    it('keeps the same outputs on a failed run as on a completed one', () => {
      const { message, ...failedOutputs } = asWith(failed);

      expect(message).toBeDefined();
      expect(failedOutputs).toEqual(asWith(completed));
    });
  });

  // The batched child already reads the persisted discoveries back from the index
  // and emits their `_source`, which carries `kibana.alert.uuid` — the same value
  // the bulk create used as the document `_id`. So the runner has the persisted
  // document id in hand and a second read here would be the same query twice.
  it('does not repeat the index read the batched child already performed', () => {
    expect(workerSteps.filter((step) => step.type === 'elasticsearch.search')).toEqual([]);
  });

  describe('fan-out', () => {
    const resolve = stepIn(workerSteps, 'resolve_fanout');
    const parallel = stepIn(workerSteps, 'run_reviews');
    const branch = (parallel?.steps ?? [])[0];
    const branchInputs = asInputs(branch);

    // The fan-out is over what PERSISTED, not over what the model produced: the
    // child's `attack_discoveries` is its read-back of the index, so every item
    // carries a real Attack Discovery document id. That is also what lets
    // `attacks_generated` and `reviews_requested` disagree.
    it('resolves fan-out from the persisted discoveries', () => {
      expect(resolve?.with?.attacks).toContain('steps.run_generation.output.attack_discoveries');
    });

    it('fans out over the resolved attacks', () => {
      expect(parallel?.foreach).toContain('steps.current_batch.output.attacks');
    });

    it('copies each batch so the inner foreach.item is the attack', () => {
      expect(stepIn(workerSteps, 'current_batch')?.with?.attacks).toBe('${{ foreach.item }}');
    });

    it('drains reviews in batches so parallel never exceeds its fan-out ceiling', () => {
      expect(stepIn(workerSteps, 'run_review_batches')?.foreach).toContain(
        'steps.resolve_dispatch.output.review_batches'
      );
    });

    // The ONLY permitted fallback is an empty array. A fallback that substituted
    // fabricated attacks would make the artifact synthetic, and would later have #19022
    // opening real Investigations for attacks that never existed.
    it('falls back to consts.no_discoveries', () => {
      expect(resolve?.with?.attacks).toContain('default: consts.no_discoveries');
    });

    it('defines no_discoveries as an empty array', () => {
      expect(worker.consts?.no_discoveries).toEqual([]);
    });

    it('declares no synthetic discovery data anywhere in either workflow', () => {
      const constNames = [...Object.keys(worker.consts ?? {}), ...Object.keys(review.consts ?? {})];

      expect(constNames.filter((name) => /stub_discover|fake|sample_attack/i.test(name))).toEqual(
        []
      );
    });

    it('does not slice discoveries off the fan-out list', () => {
      expect(resolve?.with?.attacks).not.toContain('slice:');
    });

    it('chunks discoveries to DEFAULT_PARALLEL_MAX_FAN_OUT', () => {
      expect(resolve?.with?.batches).toContain(`chunk: ${DEFAULT_PARALLEL_MAX_FAN_OUT}`);
    });

    describe('drain of an oversized generation', () => {
      // Evaluates the authored `${{ }}` expressions, not a copy of them, so a YAML
      // edit that reintroduces a slice or a tighter chunk is a failed test rather
      // than a comment drift. This is the data plane of a 150-discovery run; it
      // does not claim Task Manager workers.
      const liquid = createWorkflowLiquidEngine();
      const overflowCount = DEFAULT_PARALLEL_MAX_FAN_OUT + 50;
      // Strips either delimiter: `data.set` steps author `${{ }}` to preserve type,
      // while `workflow.output` uses `{{ }}`.
      const evaluate = (expression: string, context: Record<string, unknown>): unknown =>
        liquid.evalValueSync(
          expression
            .replace(/^\$?\{\{/, '')
            .replace(/\}\}$/, '')
            .trim(),
          context
        );
      const contextFor = (attackDiscoveries: unknown): Record<string, unknown> => ({
        consts: { no_discoveries: worker.consts?.no_discoveries },
        steps: {
          run_generation: {
            output:
              attackDiscoveries === undefined ? {} : { attack_discoveries: attackDiscoveries },
          },
        },
      });
      // Shaped like the persisted `_source` documents the batched child emits,
      // whose fields are flat dotted keys.
      const discoveries = (count: number): Array<{ 'kibana.alert.uuid': string }> =>
        Array.from({ length: count }, (_, index) => ({
          'kibana.alert.uuid': `discovery-${index}`,
        }));

      it('counts every discovery in an oversized generation', () => {
        expect(
          evaluate(String(resolve?.with?.attack_count), contextFor(discoveries(overflowCount)))
        ).toBe(overflowCount);
      });

      it('splits an oversized generation into a full batch and a remainder', () => {
        const batches = evaluate(
          String(resolve?.with?.batches),
          contextFor(discoveries(overflowCount))
        ) as unknown[][];

        expect(batches.map((batch) => batch.length)).toEqual([DEFAULT_PARALLEL_MAX_FAN_OUT, 50]);
      });

      it('keeps every discovery across batches', () => {
        const batches = evaluate(
          String(resolve?.with?.batches),
          contextFor(discoveries(overflowCount))
        ) as Array<Array<{ 'kibana.alert.uuid': string }>>;

        expect(batches.flat()).toEqual(discoveries(overflowCount));
      });

      it('fits a generation at the fan-out ceiling into one batch', () => {
        const batches = evaluate(
          String(resolve?.with?.batches),
          contextFor(discoveries(DEFAULT_PARALLEL_MAX_FAN_OUT))
        ) as unknown[][];

        expect(batches.map((batch) => batch.length)).toEqual([DEFAULT_PARALLEL_MAX_FAN_OUT]);
      });

      it.each([
        ['an empty array', []],
        ['null', null],
        ['no hits at all', undefined],
      ])('does not invent a batch when the read returned %s', (_name, attackDiscoveries) => {
        expect(evaluate(String(resolve?.with?.batches), contextFor(attackDiscoveries))).toEqual([]);
      });

      it('requests a review for every discovery in an oversized generation', () => {
        const attackCount = evaluate(
          String(resolve?.with?.attack_count),
          contextFor(discoveries(overflowCount))
        );

        expect(
          evaluate(String(stepIn(workerSteps, 'emit_result')?.with?.reviews_requested), {
            steps: { resolve_fanout: { output: { attack_count: attackCount } } },
          })
        ).toBe(overflowCount);
      });

      it('does not skip fan-out for an oversized generation', () => {
        expect(
          evaluate(String(stepIn(workerSteps, 'log_empty_run')?.if), {
            steps: { resolve_fanout: { output: { attack_count: overflowCount } } },
          })
        ).toBe(false);
      });
    });

    // DEFAULT_PARALLEL_MAX_CONCURRENCY is 20, enforced by the schema as an error.
    it('sets parallel concurrency above zero', () => {
      expect(parallel?.concurrency?.max).toBeGreaterThan(0);
    });

    it('sets parallel concurrency within the schema ceiling', () => {
      expect(parallel?.concurrency?.max).toBeLessThanOrEqual(20);
    });

    it('settles every branch so one failed review does not abandon the rest', () => {
      expect(parallel?.mode).toBe('settled');
    });

    it('puts exactly one step in each parallel branch', () => {
      expect(parallel?.steps).toHaveLength(1);
    });

    // `executeAsync`, not `execute`: a review parks on its escalation gate for up to
    // `176h`, and a synchronous launch would park this run with it. Two things then
    // kill the analyst's decision window, because a run waiting on a child both burns
    // its own wall clock and holds its concurrency slot: this run's workflow timeout,
    // and the next scheduled run cancelling this one under `cancel-in-progress`.
    // Either one cancels the review, which leaves the Investigation open and the
    // proposal `pending` forever -- nothing settles a cancelled gate, and dispatch
    // never hands that attack out again. Human time cannot share an execution with
    // machine cadence. Re-dispatch stays safe without the join: the review's own
    // `drop max 1`, keyed per attack, turns a second launch away.
    it('launches each review detached from this run', () => {
      expect(branch?.type).toBe('workflow.executeAsync');
    });

    it('launches the review workflow once per attack', () => {
      expect(branch?.with?.['workflow-id']).toBe(ALERTZERO_ATTACK_DISCOVERY_REVIEW_WORKFLOW_ID);
    });

    // A parallel branch body must be a straight-line sequence of steps: no nested flow
    // control, and no step-level `if`, `timeout`, or `on-failure`.
    it.each(['cases', 'foreach', 'if', 'on-failure', 'timeout'] as const)(
      'keeps the branch body free of %s',
      (field) => {
        expect(flatten(parallel?.steps ?? []).filter((step) => step[field] !== undefined)).toEqual(
          []
        );
      }
    );

    // Generation now comes from the batched child, which emits persisted alert
    // `_source` documents. Their discovery fields are namespaced AND written as
    // flat dotted keys, so a dotted-path read resolves to empty and every review
    // would be dispatched with no title and no alert ids -- silently, because the
    // review steps are stubs and an empty title still satisfies `required`.
    // Rendering against the real `_source` shape is what makes this a real check;
    // asserting the template text alone would not catch the shape mismatch.
    describe('per-attack review inputs', () => {
      const liquidEngine = createWorkflowLiquidEngine();
      // `match_fingerprints` reads the persisted dotted keys and emits these fields.
      const persistedAttack = {
        attack_discovery_id: 'attack-hash-1',
        title: 'Suspicious lateral movement',
        alert_ids: ['alert-1', 'alert-2'],
        summary_markdown: 'A **summary**',
        related_investigation_id: '',
        related_link_reason: '',
        sibling_alert_ids: ['alert-3'],
        sibling_attack_discovery_ids: ['attack-hash-2'],
      };

      const render = (template: unknown) =>
        liquidEngine.parseAndRender(
          String(template).replace(/^\$\{\{(.*)\}\}$/s, '{{$1| json }}'),
          {
            foreach: { item: persistedAttack },
          }
        );

      // The bulk create indexes each candidate under `kibana.alert.uuid`, so the
      // `_source` field and the document `_id` are the same value and the runner
      // needs no second index read to recover it. Everything the review does to
      // the attack — the by-reference attachment and every `setAttackStatus`
      // write — keys on `attack_discovery_id`.
      it.each([
        ['title', 'Suspicious lateral movement'],
        ['alert_ids', '["alert-1","alert-2"]'],
        ['sibling_alert_ids', '["alert-3"]'],
        ['sibling_attack_discovery_ids', '["attack-hash-2"]'],
        ['related_link_reason', ''],
        ['summary_markdown', 'A **summary**'],
        ['attack_discovery_id', 'attack-hash-1'],
      ])('resolves %s against a persisted attack document', async (field, expected) => {
        await expect(render(branchInputs[field])).resolves.toBe(expected);
      });

      // `${{ }}` preserves the array type; `{{ }}` would stringify it.
      it('passes alert_ids as a typed array rather than a string', () => {
        expect(String(branchInputs.alert_ids).startsWith('${{')).toBe(true);
      });

      // The anonymized fields, matching what the previous inline handover passed.
      // De-anonymizing reviews is a behaviour change owned by #19022 / #19211.
      it.each(['title', 'alert_ids', 'summary_markdown'])(
        'reads the anonymized %s, not its _with_replacements twin',
        (field) => {
          expect(String(branchInputs[field])).not.toContain('with_replacements');
        }
      );
    });

    it('passes autonomy through as a typed enum', () => {
      expect(branchInputs.autonomy).toBe('${{ inputs.autonomy }}');
    });

    // The runner only forwards the value, so a level it accepts that the review rejects
    // fails validation on the child rather than on the input that supplied it.
    it('accepts exactly the autonomy levels the review accepts', () => {
      expect(worker.triggers?.[0]?.inputs?.properties?.autonomy?.enum).toEqual(
        review.triggers?.[0]?.inputs?.properties?.autonomy?.enum
      );
    });

    // The handover `id` is the LLM UUID, not the persisted ES `_id`. Passing it
    // would give the review an identifier that resolves to nothing.
    it('does not pass the handover id through to the review', () => {
      expect(branchInputs.id).toBeUndefined();
    });

    it('passes parent_run_id through to the review', () => {
      expect(branchInputs.parent_run_id).toContain('execution.id');
    });

    it('logs an empty generation with a console step', () => {
      expect(stepIn(workerSteps, 'log_empty_run')?.type).toBe('console');
    });

    it('skips the fan-out when attack_count is zero', () => {
      expect(stepIn(workerSteps, 'log_empty_run')?.if).toContain('attack_count == 0');
    });

    it('requests a review for every persisted attack', () => {
      expect(stepIn(workerSteps, 'emit_result')?.with?.reviews_requested).toContain(
        'steps.resolve_fanout.output.attack_count'
      );
    });

    // dej611 on elastic/kibana#290732 asked whether `reviews_requested` is worth
    // reporting when it can never disagree with `attacks_generated`. On merged
    // main he was right: both read `resolve_fanout`. These four assertions are
    // the fix, and they exist to stop the two collapsing back onto one source.
    describe('generation and dispatch counts measure different things', () => {
      const emit = stepIn(workerSteps, 'emit_result');

      it('sources attacks_generated from the pre-persist count', () => {
        expect(emit?.with?.attacks_generated).toContain(
          'steps.run_generation.output.discoveries_generated'
        );
      });

      // `attack_discoveries` is the child's read-back of what PERSISTED, so
      // sizing it would measure dispatch a second time under a generation name.
      it('does not size attacks_generated off the persisted discoveries', () => {
        expect(emit?.with?.attacks_generated).not.toContain('attack_discoveries');
      });

      it('does not source attacks_generated from the fan-out', () => {
        expect(emit?.with?.attacks_generated).not.toContain('resolve_fanout');
      });

      it('does not source reviews_requested from the run step', () => {
        expect(emit?.with?.reviews_requested).not.toContain('run_generation');
      });
    });

    // There is no failed-review count to report: the reviews are dispatched detached,
    // so this run terminalizes without learning any of their outcomes. Reporting a
    // number here would mean joining them, which is exactly what must not happen.
    // A failed review is visible in its own execution and in the journal it writes.
    it('reports no review outcome it cannot observe', () => {
      expect(stepIn(workerSteps, 'emit_result')?.with?.reviews_failed).toBeUndefined();
    });

    it('accumulates no per-batch review counts', () => {
      expect(workerStepNames).not.toContain('accumulate_failed');
    });
  });

  describe('review workflow', () => {
    const verdictSwitch = stepIn(reviewSteps, 'apply_verdict');
    const caseStep = (match: string) =>
      (verdictSwitch?.cases ?? []).find((c) => c.match === match)?.steps[0];

    it('has a switch case for every known verdict', () => {
      expect(new Set((verdictSwitch?.cases ?? []).map((c) => c.match))).toEqual(new Set(VERDICTS));
    });

    it('has no stray switch cases beyond the known verdicts', () => {
      expect(verdictSwitch?.cases ?? []).toHaveLength(VERDICTS.length);
    });

    it('still routes an out-of-enum verdict somewhere rather than dropping it', () => {
      expect(verdictSwitch?.default ?? []).not.toHaveLength(0);
    });

    it('applies the verdict with a switch', () => {
      expect(verdictSwitch?.type).toBe('switch');
    });

    // The verdict arrives from another workflow, so `resolve_analysis` is the one
    // place it is interpreted and every reader below goes through it.
    it('switches on the resolved analysis verdict', () => {
      expect(verdictSwitch?.expression).toBe('{{ steps.resolve_analysis.output.verdict }}');
    });

    it('does not switch on an input the caller could set', () => {
      expect(verdictSwitch?.expression).not.toContain('inputs.');
    });

    // Both escalating verdicts reach the same gate, which is why neither case
    // carries an escalation of its own — it would have to be written twice.
    it.each(['inconclusive', 'true_positive'] as const)(
      'routes %s to the escalation gate',
      (verdict) => {
        expect(caseStep(verdict)?.with?.escalate).toBe(true);
      }
    );

    // The verdict is the analysis's to decide, so there is no longer an input that
    // can set it. An analyst can read the classification but not override it.
    it('takes no verdict input', () => {
      expect(review.triggers?.[0]?.inputs?.properties?.stub_verdict).toBeUndefined();
    });

    // Every console stub is now gone: `run_fp_tp_analysis` calls the real analysis
    // workflow, and `report_unknown_verdict` is a defensive default arm rather than
    // a placeholder.
    it('leaves exactly one console step', () => {
      expect(
        reviewSteps.filter((step) => step.type === 'console').map((step) => step.name)
      ).toEqual(['report_unknown_verdict']);
    });

    it.each([
      ['resolve_investigation_id', 'data.set'],
      ['resolve_display_text', 'kibana.request'],
      ['open_investigation', 'ai.conversation.create'],
      ['verify_investigation', 'ai.conversation.metadata.read'],
      ['attach_discovery', 'ai.attachment.add'],
      ['attach_alerts', 'foreach'],
      ['attach_alert_batch', 'ai.attachment.add'],
      ['verify_evidence', 'ai.attachment.read'],
      ['collect_impact_entities', 'security.getAlertEntities'],
      ['attach_impact', 'investigations.attachImpact'],
      ['journal_impact_recorded', 'workflow.execute'],
      ['run_fp_tp_analysis', 'workflow.execute'],
      ['resolve_analysis', 'data.set'],
      ['attach_verdict', 'ai.attachment.add'],
      ['refresh_verdict', 'ai.attachment.update'],
      ['close_investigation_false_positive', 'ai.conversation.metadata.patch'],
      ['close_attack_false_positive', 'security.setAttackStatus'],
      ['record_analysis_failure', 'ai.conversation.metadata.patch'],
      ['escalation_gate', 'workflow.execute'],
      ['record_gate_failed', 'ai.conversation.metadata.patch'],
      ['read_proposal_decision', 'kibana.request'],
      ['close_investigation_declined', 'ai.conversation.metadata.patch'],
      ['close_attack_declined', 'security.setAttackStatus'],
      ['record_decision_lapsed', 'ai.conversation.metadata.patch'],
    ] as const)('implements %s as a real %s step', (name, type) => {
      expect(stepIn(reviewSteps, name)?.type).toBe(type);
    });

    describe('the FP/TP analysis handoff', () => {
      const runAnalysis = stepIn(reviewSteps, 'run_fp_tp_analysis');
      const analysisInputs = asInputs(runAnalysis);

      it('calls the analysis workflow', () => {
        expect(runAnalysis?.with?.['workflow-id']).toBe(
          ALERTZERO_ATTACK_DISCOVERY_FP_TP_ANALYSIS_WORKFLOW_ID
        );
      });

      // Synchronous: the review needs the verdict inline, and every write the
      // verdict produces is the review's.
      it('waits for the verdict rather than dispatching detached', () => {
        expect(runAnalysis?.type).toBe('workflow.execute');
      });

      // IDS ONLY. The analysis loads the authoritative documents itself, so a retry
      // cannot reason over a copy of either that went stale between attempts.
      it('hands the analysis nothing but the two ids', () => {
        expect(Object.keys(analysisInputs).sort()).toEqual([
          'attack_discovery_id',
          'investigation_id',
        ]);
      });

      it('names the attack under review', () => {
        expect(analysisInputs.attack_discovery_id).toBe('{{ inputs.attack_discovery_id }}');
      });

      it('names the Investigation by its derived id', () => {
        expect(analysisInputs.investigation_id).toBe(derivedInvestigationId);
      });

      // The failure contract: the analysis fails its run rather than classifying,
      // and continuing is what lets `resolve_analysis` route that to the `failed`
      // arm instead of abandoning the Investigation mid-review.
      it('continues when the analysis fails so the failure can be recorded', () => {
        expect(runAnalysis?.['on-failure']?.continue).toBe(true);
      });

      it('runs the analysis before applying a verdict', () => {
        expect(reviewStepNames.indexOf('run_fp_tp_analysis')).toBeLessThan(
          reviewStepNames.indexOf('apply_verdict')
        );
      });
    });

    describe('the resolved analysis result', () => {
      const resolved = asWith(stepIn(reviewSteps, 'resolve_analysis'));

      // Renders the mapping exactly as the engine will, so each assertion reads the
      // value a real execution produces rather than the template source. `output` is
      // what a failed child leaves behind: nothing.
      const resolve = (template: string, output: Record<string, string> = {}) =>
        createWorkflowLiquidEngine().parseAndRender(template, {
          consts: review.consts,
          execution: { id: 'review-run-1' },
          steps: { run_fp_tp_analysis: { output } },
        });

      // A failed child hands its parent nothing, so an absent verdict IS the
      // failure signal. This is the whole `failed` mapping.
      it('falls back to the failed verdict when the analysis produced none', async () => {
        await expect(resolve(resolved.verdict)).resolves.toBe('failed');
      });

      it('takes the analysis verdict when there is one', async () => {
        await expect(resolve(resolved.verdict, { verdict: 'false_positive' })).resolves.toBe(
          'false_positive'
        );
      });

      it('names failed as an execution state rather than a classification', () => {
        expect(review.consts?.failed_verdict).toBe('failed');
      });

      // The attachment requires a summary, so a failed analysis has to supply one
      // rather than attach an empty verdict. The execution reference is what makes
      // the failure investigable, since the error itself lives in workflow history.
      it('explains the failure when the analysis produced no summary', async () => {
        await expect(resolve(resolved.summary_markdown)).resolves.toContain(
          'See review execution review-run-1'
        );
      });

      // The `{% if %}` rather than `| default:` is load-bearing: appending the
      // execution id after a `default:` would append it to the child's summary too.
      it('passes the analysis summary through untouched when there is one', async () => {
        await expect(
          resolve(resolved.summary_markdown, { summary_markdown: 'A **summary**' })
        ).resolves.toBe('A **summary**');
      });

      // `${{ }}`, not `{{ }}`: the rationale is optional, and the attachment's
      // renderer null-checks it, so a stringified absence would render an empty
      // `## Rationale` section.
      it('keeps an absent rationale absent rather than empty', () => {
        expect(resolved.rationale_markdown).toBe(
          '${{ steps.run_fp_tp_analysis.output.rationale_markdown }}'
        );
      });
    });

    describe('the Investigation', () => {
      const open = stepIn(reviewSteps, 'open_investigation');

      it('applies the investigation template', () => {
        expect(open?.with?.template_id).toBe('investigation');
      });

      // A Worker-private Investigation is invisible to the analysts it exists for.
      it('is readable by anyone in the space', () => {
        expect((open?.with?.access_control as { access_mode?: string })?.access_mode).toBe(
          'public'
        );
      });

      // A re-review of the same attack derives the same `conversation_id`, and
      // `ai.conversation.create` indexes with `op_type: 'create'`, so the second
      // create 409s. That 409 is the expected outcome, not a failure — it is what
      // proves the first Investigation is still the only one. `verify_investigation`
      // below is what keeps a GENUINE create failure fatal.
      it('continues past a 409 from a re-review', () => {
        expect(open?.['on-failure']).toEqual({ continue: true });
      });

      // The RUNNER's execution, which is the only record of which attacks came out of
      // one Worker run. This review's own `execution.id` is unique per attack, so
      // recording it here would group nothing and quietly break the telemetry that
      // reads this field.
      it('records the Worker run that produced it, not its own execution', () => {
        const metadata = open?.with?.metadata as Record<string, string | string[]> | undefined;

        expect(metadata?.workflow_execution_ids).toEqual(['{{ inputs.parent_run_id }}']);
      });

      it('appends the runner ID when reusing an investigation without changing its metadata at creation', () => {
        const append = stepIn(reviewSteps, 'append_workflow_execution');
        expect(append?.type).toBe('investigations.appendWorkflowExecutionId');
        expect(append?.['on-failure']).toEqual({ continue: true });
        expect(append?.if).toBe('${{ inputs.parent_run_id != blank }}');
        expect(append?.with).toEqual({
          conversationId: '{{ steps.resolve_investigation_id.output.investigation_id }}',
          workflowExecutionId: '{{ inputs.parent_run_id }}',
        });
        const names = reviewSteps.map(({ name }) => name);
        expect(names.indexOf('verify_investigation')).toBeLessThan(
          names.indexOf('append_workflow_execution')
        );
        expect(names.indexOf('append_workflow_execution')).toBeLessThan(
          names.indexOf('run_fp_tp_analysis')
        );
      });

      // #19022 asks for the narrative on the Investigation itself, not only in an
      // attachment, so it is readable without resolving anything.
      // Plain text, because the Investigation list and overview show it as-is.
      it('seeds the attack narrative into summary', () => {
        const metadata = open?.with?.metadata as Record<string, string | string[]> | undefined;

        expect(metadata?.summary).toBe(
          "{{ steps.resolve_display_text.output.data[0].summary_markdown | remove: '`' | default: inputs.summary_markdown | truncate: 8000 }}"
        );
      });

      // kibana-q0t5. The Investigation id is a pure function of the attack, so every
      // execution that reviews the same attack addresses the same Investigation.
      // Nothing downstream may read the id back off the create: on a re-review that
      // step 409s and produces no output.
      it('addresses the Investigation by the id derived from the attack', () => {
        expect(open?.with?.conversation_id).toBe(derivedInvestigationId);
      });

      it('derives that id from the attack, not from the execution', () => {
        expect(asWith(stepIn(reviewSteps, 'resolve_investigation_id')).investigation_id).toContain(
          'inputs.attack_discovery_id'
        );
      });

      // `ai.conversation.create` types `conversation_id` as `z.uuid()`, which enforces
      // the RFC 9562 version and variant nibbles. `attack_discovery_id` is a SHA-256
      // hex, so a raw 8-4-4-4-12 slice of it satisfies that only about one time in
      // eight. Both nibbles are forced instead, making this a UUIDv8 — the version
      // reserved for ids derived from custom data. Rendered here rather than asserted
      // as a string, because what matters is the value the engine produces.
      it('derives an id the create step will accept', async () => {
        expect(z.uuid().safeParse(await renderInvestigationId(AN_ATTACK_ID)).success).toBe(true);
      });

      it('derives the same id every time for one attack', async () => {
        expect(await renderInvestigationId(AN_ATTACK_ID)).toBe(
          await renderInvestigationId(AN_ATTACK_ID)
        );
      });

      it('derives a different id for a different attack', async () => {
        expect(await renderInvestigationId(AN_ATTACK_ID)).not.toBe(
          await renderInvestigationId(ANOTHER_ATTACK_ID)
        );
      });

      it('leaves no step reading the conversation id back off the create', () => {
        expect(
          reviewSteps.filter((step) =>
            JSON.stringify(step.with ?? {}).includes('open_investigation.output')
          )
        ).toEqual([]);
      });

      // Impact reads the correlated alerts through the Security step, and nothing reads the
      // attack from Elasticsearch. The direct reads are the fingerprint, for continuation
      // alert ids, and the detection alerts index, to verify the retirement.
      it('reads Elasticsearch only for the fingerprint and the retired alerts', () => {
        const reads = reviewSteps.filter((step) => step.type.startsWith('elasticsearch.'));

        expect(reads.map((step) => step.name)).toEqual([
          'read_fingerprint_alerts',
          'verify_alerts_retired',
          'read_fingerprint_alerts_after_gate',
        ]);
        expect(new Set(reads.map((step) => step.with?.index))).toEqual(
          new Set([
            'ai-index-idx-security-attack-fingerprints',
            '.alerts-security.alerts-{{ workflow.spaceId }}',
          ])
        );
      });

      // The fingerprint index is shared, and the Investigation id has no space
      // component. Both reads have to name this space or they can return another
      // space's alert ids.
      it('limits both fingerprint reads to the executing space', () => {
        for (const name of ['read_fingerprint_alerts', 'read_fingerprint_alerts_after_gate']) {
          const filters = (
            stepIn(reviewSteps, name)?.with?.query as {
              bool?: { filter?: Array<{ term?: Record<string, string> }> };
            }
          )?.bool?.filter;

          expect(filters).toEqual(
            expect.arrayContaining([
              { term: { type: 'security.attack_fingerprint' } },
              { term: { 'attributes.space_id': '{{ workflow.spaceId }}' } },
            ])
          );
        }
      });

      it('does not run an agent against the Investigation', () => {
        expect(reviewSteps.filter((step) => step.type === 'ai.agent')).toEqual([]);
      });

      // kibana-d7aa: uniqueness is the persist 409 on the attack hash, not a
      // review-side lookup. A regrouped alert set, and Kibana scheduled AD vs this
      // Worker (`ownerId` differs), and a manual run vs this Worker (the user who
      // last saved the Worker shares `ownerId`, so `generation_source` is the split),
      // are intentional producer splits.
      // The only step between them reads the DISCOVERY's display text, not the
      // Investigation, so there is still no Investigation lookup before the create.
      it('derives the Investigation id first, with no Investigation lookup before it', () => {
        expect(review.steps.map((step) => step.name).slice(0, 3)).toEqual([
          'resolve_investigation_id',
          'resolve_display_text',
          'open_investigation',
        ]);
      });
    });

    // The inputs are the persisted, anonymized text with `{{ field value }}` tokens,
    // which plain text and plain markdown surfaces would show raw. Every surface an
    // analyst reads takes the display text instead, and falls back to the inputs
    // when the step failed.
    describe('display text', () => {
      const HOST_UUID = '2911864a-7591-4fdd-8c40-be92b7c5507f';
      const anonymizedInputs = {
        alert_ids: ['alert-1'],
        summary_markdown: `OneNote file on {{ host.name ${HOST_UUID} }} ran curl`,
        title: `Qbot on ${HOST_UUID}`,
      };
      // As the find API returns it: field values as inline code, original values restored.
      const displayText = {
        summary_markdown: 'OneNote file on `SRVWIN04` ran curl',
        title: 'Qbot on SRVWIN04',
      };
      const render = (template: unknown, discovery?: Record<string, string>) =>
        createWorkflowLiquidEngine().parseAndRender(String(template), {
          consts: review.consts,
          inputs: anonymizedInputs,
          steps: {
            resolve_analysis: { output: { verdict: 'inconclusive' } },
            resolve_display_text: discovery != null ? { output: { data: [discovery] } } : {},
          },
        });
      const open = () => asWith(stepIn(reviewSteps, 'open_investigation'));
      const metadata = () => open().metadata as unknown as Record<string, string>;
      const comment = () => asWith(stepIn(reviewSteps, 'resolve_escalation')).comment;

      // The public find API, so the text is rendered and de-anonymized by the product
      // itself, under the workflow identity's privileges.
      it('reads the discovery under review from the find API, in its space', () => {
        expect(stepIn(reviewSteps, 'resolve_display_text')?.with).toEqual({
          headers: { 'elastic-api-version': '2023-10-31' },
          method: 'GET',
          path: '/s/{{ workflow.spaceId }}/api/attack_discovery/_find',
          query: { ids: '{{ inputs.attack_discovery_id }}', include_all_authors: 'true' },
        });
      });

      // One retry, since a transient failure leaves the fallback text in place for good, and
      // then the review continues on the inputs.
      it('retries once, then continues when the display text cannot be read', () => {
        expect(stepIn(reviewSteps, 'resolve_display_text')?.['on-failure']).toEqual({
          continue: true,
          retry: { delay: '5s', 'max-attempts': 1 },
        });
      });

      it('bounds each attempt well below the transport default', () => {
        expect(stepIn(reviewSteps, 'resolve_display_text')?.timeout).toBe('30s');
      });

      it.each([
        ['the Investigation title', () => open().title, displayText.title],
        [
          'the Investigation summary',
          () => metadata().summary,
          'OneNote file on SRVWIN04 ran curl',
        ],
      ])('uses the display text for %s', async (_, template, expected) => {
        expect(await render(template(), displayText)).toBe(expected);
      });

      it.each([
        ['the Investigation title', () => open().title, anonymizedInputs.title],
        ['the Investigation summary', () => metadata().summary, anonymizedInputs.summary_markdown],
      ])('falls back to the inputs for %s', async (_, template, expected) => {
        expect(await render(template())).toBe(expected);
      });

      it('falls back to the inputs when the find API returns no discovery', async () => {
        const rendered = await createWorkflowLiquidEngine().parseAndRender(String(open().title), {
          inputs: anonymizedInputs,
          steps: { resolve_display_text: { output: { data: [] } } },
        });

        expect(rendered).toBe(anonymizedInputs.title);
      });

      it('keeps the Investigation summary within the discovery bound', async () => {
        const rendered = await render(metadata().summary, {
          ...displayText,
          summary_markdown: 'a'.repeat(9000),
        });

        expect(rendered.length).toBeLessThanOrEqual(8000);
      });

      it('names the discovery by its display title in the journal', async () => {
        const journal = asInputs(stepIn(reviewSteps, 'journal_review_started')).message;

        expect(await render(journal, displayText)).toContain(`"${displayText.title}"`);
      });

      // A re-review cannot repair the Investigation title or summary, because its create
      // 409s, so the journal is the only record that the fallback was used.
      describe('journal fallback note', () => {
        const NOTE = 'shown anonymized';
        const journal = () =>
          String(asInputs(stepIn(reviewSteps, 'journal_review_started')).message);

        it('says the text is anonymized when the display text could not be read', async () => {
          expect(await render(journal())).toContain(NOTE);
        });

        it('says nothing about it when the display text was read', async () => {
          const rendered = await render(journal(), displayText);

          expect(rendered).not.toContain(NOTE);
          expect(rendered).toContain(`"${displayText.title}". 1 correlated detection alert(s).`);
        });

        it('keeps the sentences separated when the note is shown', async () => {
          expect(await render(journal())).toContain(
            `"${anonymizedInputs.title}". Could not read the discovery's display text, so names and values below are shown anonymized. 1 correlated detection alert(s).`
          );
        });
      });

      // The AlertZero queue row shows the proposal's title as its summary.
      it('titles the proposal with the display title', async () => {
        const title = asInputs(stepIn(reviewSteps, 'escalation_gate')).title;

        expect(await render(title, displayText)).toBe(displayText.title);
      });

      it('falls back to the input title for the proposal', async () => {
        const title = asInputs(stepIn(reviewSteps, 'escalation_gate')).title;

        expect(await render(title)).toBe(anonymizedInputs.title);
      });

      it('shows the display title and summary in the proposal comment, with no tokens', async () => {
        const rendered = await render(comment(), displayText);

        expect(rendered).toContain(`## ${displayText.title}`);
        expect(rendered).toContain(displayText.summary_markdown);
        expect(rendered).not.toContain('{{');
      });

      // The proposal record bounds its comment at 8192 characters.
      it('keeps the proposal comment within the proposal bound at the largest title and summary', async () => {
        const rendered = await render(comment(), {
          ...displayText,
          summary_markdown: 'a'.repeat(8000),
          title: 't'.repeat(1024),
        });

        expect(rendered.length).toBeLessThanOrEqual(8192);
      });
    });

    // `open_investigation` can no longer fail the review on its own: a 409 from a
    // re-review has to continue. This read is what restores the hard stop, so a
    // create that failed for any other reason still ends the run before anything
    // tries to attach to an Investigation that is not there.
    describe('the Investigation guard', () => {
      const verify = stepIn(reviewSteps, 'verify_investigation');

      it('reads the Investigation the review will write to', () => {
        expect(verify?.type).toBe('ai.conversation.metadata.read');
      });

      it('reads it by the derived id', () => {
        expect(verify?.with?.conversation_id).toBe(derivedInvestigationId);
      });

      it('fails the review when the Investigation is not there', () => {
        expect(verify?.['on-failure']).toBeUndefined();
      });

      it('runs before anything attaches to the Investigation', () => {
        expect(reviewStepNames.indexOf('verify_investigation')).toBeLessThan(
          reviewStepNames.indexOf('attach_discovery')
        );
      });
    });

    // The same split the Investigation guard above makes, applied to the evidence: the
    // adds have to continue past the 409 a re-review raises, which also swallows a
    // genuine failure, so the discovery is read back to tell the two apart. Without it
    // a review that attached nothing would journal that it attached evidence and then
    // publish a verdict about evidence that is not there.
    describe('the evidence guard', () => {
      const verify = stepIn(reviewSteps, 'verify_evidence');

      it('reads the discovery attachment back', () => {
        expect(verify?.type).toBe('ai.attachment.read');
      });

      it('reads the fixed discovery attachment id', () => {
        expect(verify?.with?.attachment_id).toBe('attack-discovery');
      });

      it('reads from the derived Investigation', () => {
        expect(verify?.with?.conversation_id).toBe(derivedInvestigationId);
      });

      it('fails the review when the discovery attachment is not there', () => {
        expect(verify?.['on-failure']).toBeUndefined();
      });

      it('runs after the evidence attaches', () => {
        expect(reviewStepNames.indexOf('verify_evidence')).toBeGreaterThan(
          reviewStepNames.indexOf('attach_alerts')
        );
      });

      // Both claims the guard exists to protect: the journal note and the verdict.
      it.each(['journal_evidence_attached', 'run_fp_tp_analysis', 'attach_verdict'])(
        'runs before %s',
        (name) => {
          expect(reviewStepNames.indexOf('verify_evidence')).toBeLessThan(
            reviewStepNames.indexOf(name)
          );
        }
      );

      // The alert batches stay best-effort: the discovery carries the full `alert_ids`
      // set, so a lost batch is a lost convenience rather than lost evidence.
      it('does not require the alert batches', () => {
        expect(JSON.stringify(verify?.with)).not.toContain('correlated-alerts');
      });
    });

    // The hosts and users the attack touched, recorded on the Investigation as the
    // Impact the AlertZero landing page filters proposals by. Bookkeeping, not
    // evidence, so none of it may fail the review.
    describe('impact', () => {
      const IMPACT_STEPS = [
        'collect_impact_entities',
        'attach_impact',
        'journal_impact_recorded',
      ] as const;

      const collect = stepIn(reviewSteps, 'collect_impact_entities');
      const attach = stepIn(reviewSteps, 'attach_impact');
      const journal = stepIn(reviewSteps, 'journal_impact_recorded');

      const { collected, entities, liquid } = IMPACT_FIXTURE;
      const evaluate = (expression: string, context: Record<string, unknown>): unknown =>
        liquid.evalValueSync(
          expression
            .replace(/^\$?\{\{/, '')
            .replace(/\}\}$/, '')
            .trim(),
          context
        );

      it('continues past every impact step that fails', () => {
        expect(
          IMPACT_STEPS.filter(
            (name) => stepIn(reviewSteps, name)?.['on-failure']?.continue !== true
          )
        ).toEqual([]);
      });

      it('runs the impact steps in order', () => {
        const positions = IMPACT_STEPS.map((name) => reviewStepNames.indexOf(name));

        expect(positions).toEqual([...positions].sort((a, b) => a - b));
      });

      it.each(['verify_evidence', 'journal_evidence_attached'])(
        'records impact after %s',
        (name) => {
          expect(reviewStepNames.indexOf(IMPACT_STEPS[0])).toBeGreaterThan(
            reviewStepNames.indexOf(name)
          );
        }
      );

      // Before the analysis, so a parked escalation gate already has its Impact and the
      // proposal shows up under the landing-page pills from the moment it is raised.
      it.each(['journal_analysis_started', 'run_fp_tp_analysis', 'escalation_gate'])(
        'records impact before %s',
        (name) => {
          expect(reviewStepNames.indexOf('journal_impact_recorded')).toBeLessThan(
            reviewStepNames.indexOf(name)
          );
        }
      );

      // The search honors the step's abort signal, so a timeout ends it. The attach does
      // not: it would keep writing after the timeout, and the journal would say it failed.
      it('bounds the read of the alerts, and not the attach', () => {
        expect(collect?.timeout).toBe('60s');
        expect(attach?.timeout).toBeUndefined();
      });

      // The step accepts alert ids up to 256 characters (`MAX_ALERT_ID_LENGTH`), and one
      // longer id would fail the whole read.
      it('accepts no alert id longer than the step does', () => {
        const alertIds = review.triggers?.[0]?.inputs?.properties?.alert_ids as
          | { items?: { maxLength?: number } }
          | undefined;

        expect(alertIds?.items?.maxLength).toBe(256);
      });

      describe('the entities', () => {
        // The entities come from a Security step that derives them with the Entity Store's
        // own rules, so the YAML holds none of that logic.
        it('come from the correlated alerts through the Security step', () => {
          expect(collect?.type).toBe('security.getAlertEntities');
          expect(collect?.with?.alert_ids).toBe('${{ inputs.alert_ids }}');
        });

        // The step derives the index from the space, and takes no other input that could
        // name one. Its default `entity_types` are the host and user the journal counts.
        it('names no index and keeps the default host and user types', () => {
          expect(Object.keys(collect?.with ?? {}).sort()).toEqual(['alert_ids', 'max_entities']);
        });

        // Room for another writer: the attach rejects a merge past 100.
        it('are capped below what one Investigation may hold', () => {
          expect(collect?.with?.max_entities).toBe('${{ consts.impact_entity_cap }}');
          expect(review.consts?.impact_entity_cap).toBe(50);
        });
      });

      describe('the attach', () => {
        it('attaches to the derived Investigation', () => {
          expect(attach?.with?.conversationId).toBe(derivedInvestigationId);
        });

        // `${{ }}` keeps the entities an array of objects. `{{ }}` would hand the step a
        // string it rejects.
        it('passes the entities with a type-preserving template', () => {
          expect(attach?.with?.entities).toBe(
            '${{ steps.collect_impact_entities.output.entities }}'
          );
        });
      });

      // The attach rejects an empty `entities`, and a skipped or failed step leaves its
      // output undefined. Each guard skips its step for both, so nothing downstream is
      // handed nothing.
      describe('the guards', () => {
        const guard = (step: YamlStep | undefined, context: Record<string, unknown>) =>
          evaluate(String(step?.if), context);

        it.each([
          ['missing', undefined, false],
          ['empty', [], false],
          ['present', ['alert-1'], true],
        ])('collects only when alert_ids is %s', (_label, alertIds, expected) => {
          expect(guard(collect, { inputs: { alert_ids: alertIds } })).toBe(expected);
        });

        it('attaches only when there are entities to attach', () => {
          const withEntities = (value: unknown) => ({
            steps: {
              collect_impact_entities: value === undefined ? {} : { output: { entities: value } },
            },
          });

          expect([
            guard(attach, withEntities(undefined)),
            guard(attach, withEntities([])),
            guard(attach, withEntities(entities)),
          ]).toEqual([false, false, true]);
        });
      });

      // Rendered through the engine, because the message is a folded scalar whose
      // phrases the YAML source splits across lines.
      describe('the journal note', () => {
        const ALERT_IDS = ['alert-1', 'alert-2', 'alert-3', 'alert-4', 'alert-5'];

        const render = (
          steps: Record<string, unknown>,
          inputs: Record<string, unknown> = { alert_ids: ALERT_IDS }
        ): Promise<string> =>
          liquid.parseAndRender(
            String((journal?.with?.inputs as Record<string, unknown> | undefined)?.message),
            { execution: { id: 'execution-1' }, inputs, steps }
          );

        it('writes to the derived Investigation', () => {
          expect(
            (journal?.with?.inputs as Record<string, unknown> | undefined)?.conversation_id
          ).toBe(derivedInvestigationId);
        });

        it('says how many hosts and users this attack recorded', async () => {
          expect(
            await render({
              attach_impact: { output: { entities } },
              collect_impact_entities: collected,
            })
          ).toBe('Recorded impact from this attack: 2 hosts, 1 user.');
        });

        // A combined count reads as that many hosts in the investigation summary.
        it.each([
          [
            'one host and one user',
            entities.slice(0, 2),
            'Recorded impact from this attack: 1 host, 1 user.',
          ],
          [
            'only hosts',
            [entities[0], entities[2]],
            'Recorded impact from this attack: 2 hosts, 0 users.',
          ],
          ['only a user', [entities[1]], 'Recorded impact from this attack: 0 hosts, 1 user.'],
        ])('counts hosts and users separately: %s', async (_label, recorded, expected) => {
          expect(
            await render({
              attach_impact: { output: { entities: recorded } },
              collect_impact_entities: {
                output: { entities: recorded, total: recorded.length, truncated: false },
              },
            })
          ).toBe(expected);
        });

        // The attach returns everything the Investigation's impact now holds, which can
        // include what an earlier review or another writer recorded.
        it('counts what this review found, not what the Investigation now holds', async () => {
          expect(
            await render({
              attach_impact: { output: { entities: [...entities, ...entities, ...entities] } },
              collect_impact_entities: collected,
            })
          ).toBe('Recorded impact from this attack: 2 hosts, 1 user.');
        });

        // `total` sums every type, so it would bring back the combined count.
        it('says when it recorded only the most alerted, without the combined total', async () => {
          expect(
            await render({
              attach_impact: { output: { entities } },
              collect_impact_entities: { output: { entities, total: 120, truncated: true } },
            })
          ).toBe(
            'Recorded impact from this attack: 2 hosts, 1 user (only its most alerted were recorded).'
          );
        });

        // A fixed sentence per error type: the raw message of an internal failure would land
        // in the Investigation, where every later agent round reads it as user input.
        it.each([
          [
            'PermissionError',
            "Could not record impact: the review's principal lacks the Manage investigations privilege.",
          ],
          [
            'NotFoundError',
            "Could not record impact: the review's principal does not own this Investigation.",
          ],
          [
            'ValidationError',
            "Could not record impact: it was rejected as invalid (an Investigation's impact holds at most 100 hosts and users).",
          ],
          [
            'ConflictError',
            'Could not record impact: another writer updated it at the same time. Re-running the review retries it.',
          ],
          ['ApiError', 'Could not record impact. See review execution execution-1.'],
          ['TimeoutError', 'Could not record impact. See review execution execution-1.'],
        ])('says why the attach failed with a %s', async (type, expected) => {
          expect(
            await render({
              attach_impact: { error: { message: 'internal detail', type } },
              collect_impact_entities: collected,
            })
          ).toBe(expected);
        });

        it('never journals the raw error message', async () => {
          expect(
            await render({
              attach_impact: { error: { message: 'internal detail', type: 'ApiError' } },
              collect_impact_entities: collected,
            })
          ).not.toContain('internal detail');
        });

        // Includes a principal that may not read the alerts index: the search fails rather
        // than returning nothing.
        it('says when the alerts could not be read', async () => {
          expect(
            await render({
              collect_impact_entities: { error: { message: 'security_exception', type: 'Error' } },
            })
          ).toBe(
            "Could not read the correlated alerts' hosts and users, so no impact was recorded. See review execution execution-1."
          );
        });

        it.each([
          ['missing', {}],
          ['empty', { alert_ids: [] }],
        ])(
          'says when the review was given no alerts, with alert_ids %s',
          async (_label, inputs) => {
            expect(await render({}, inputs)).toBe(
              'No impact recorded: the review was given no correlated alerts.'
            );
          }
        );

        it('says when there was nothing to record, and how many alerts it read', async () => {
          expect(
            await render({
              collect_impact_entities: { output: { entities: [], total: 0, truncated: false } },
            })
          ).toBe('No impact recorded: the 5 correlated alert(s) name no host or user.');
        });
      });
    });

    describe('attachments', () => {
      const attachments = reviewSteps.filter((step) => step.type === 'ai.attachment.add');

      // Evidence goes on as attachments, never as chat messages: a message would
      // wake the agent on a conversation the Worker is only writing to.
      it('adds exactly three evidence attachments', () => {
        expect(attachments).toHaveLength(3);
      });

      // Impact is the one other attachment, and it is bookkeeping, not evidence. Reads and
      // the verdict refresh write no new attachment, nor do investigation metadata updates.
      it('writes no other attachment than the Impact', () => {
        const evidenceSteps = ['ai.attachment.add', 'ai.attachment.read', 'ai.attachment.update'];

        expect(
          reviewSteps
            .filter(
              (step) =>
                (step.type.startsWith('ai.attachment.') ||
                  step.type.startsWith('investigations.attach')) &&
                !evidenceSteps.includes(step.type)
            )
            .map((step) => step.type)
        ).toEqual(['investigations.attachImpact']);
      });

      // Every one domain-typed. A generic `text` attachment would carry the verdict
      // as prose, leaving nothing for a reader to branch on.
      it('attaches the discovery, its alerts, and the verdict', () => {
        expect(attachments.map((step) => step.with?.type)).toEqual([
          'security.attack_discovery',
          'security.alerts',
          'security.attack_discovery.verdict',
        ]);
      });

      // The heading and the narrative are rendered by the type from these fields, so
      // the workflow passes the verdict as an enum rather than as assembled markdown.
      // All three come from the analysis via `resolve_analysis`: the summary is the
      // conclusion's, not the discovery's `inputs.summary_markdown`.
      it('passes the verdict as structured data rather than a markdown blob', () => {
        expect(stepIn(reviewSteps, 'attach_verdict')?.with?.data).toEqual({
          summary_markdown: '{{ steps.resolve_analysis.output.summary_markdown }}',
          verdict: '{{ steps.resolve_analysis.output.verdict }}',
          rationale_markdown: '${{ steps.resolve_analysis.output.rationale_markdown }}',
        });
      });

      // By reference: the type resolves the discovery out of the ad-hoc index at
      // add time, so nothing has to be copied through the workflow.
      it('attaches the discovery by reference to its persisted document id', () => {
        expect(stepIn(reviewSteps, 'attach_discovery')?.with?.origin).toBe(
          '{{ inputs.attack_discovery_id }}'
        );
      });

      it('renders the discovery inline in the Investigation transcript', () => {
        expect(stepIn(reviewSteps, 'attach_discovery')?.with?.render_inline).toBe(true);
      });

      it('attaches the discovery before FP/TP analysis', () => {
        expect(reviewStepNames.indexOf('attach_discovery')).toBeLessThan(
          reviewStepNames.indexOf('run_fp_tp_analysis')
        );
      });

      // Reversed once the verdict got a client renderer: `render_inline` decides whether
      // the UI shows the attachment when the Investigation is opened, and shows nothing of
      // the sort for a type with no renderer. It is not a chat message and does not wake
      // the agent, so it is not a substitute comment — the journal is the narrative
      // surface, and the conclusion is what an analyst opens the Investigation to read.
      it('renders the verdict inline in the Investigation transcript', () => {
        expect(stepIn(reviewSteps, 'attach_verdict')?.with?.render_inline).toBe(true);
      });

      it('does not pass by-value data for the by-reference attachment', () => {
        expect(stepIn(reviewSteps, 'attach_discovery')?.with?.data).toBeUndefined();
      });

      // `security.alerts` caps `alertIds` at ALERTS_BATCH_MAX_SIZE, and an
      // oversized batch does not truncate — it fails validation, which under
      // `on-failure: continue` attaches nothing at all. So the chunk size is
      // load-bearing, not a tuning knob.
      it('batches the alert ids to the size the attachment schema accepts', () => {
        expect(review.consts?.alerts_per_attachment).toBe(20);
      });

      it('chunks the alert ids by that batch size', () => {
        expect(stepIn(reviewSteps, 'attach_alerts')?.foreach).toBe(
          '{{ inputs.alert_ids | default: consts.no_alert_ids | chunk: consts.alerts_per_attachment }}'
        );
      });

      // `${{ }}` preserves the array type; `{{ }}` would stringify the batch.
      it('attaches each batch as a typed array', () => {
        expect(
          (stepIn(reviewSteps, 'attach_alert_batch')?.with?.data as { alertIds?: string })?.alertIds
        ).toBe('${{ foreach.item }}');
      });

      // Written after the analysis so it reflects the result, and separate from the
      // evidence so the conclusion is visible apart from what it was drawn from.
      it('writes the verdict attachment after the analysis step', () => {
        expect(reviewStepNames.indexOf('attach_verdict')).toBeGreaterThan(
          reviewStepNames.indexOf('run_fp_tp_analysis')
        );
      });

      // Fixed ids so a retry against the SAME conversation 409s rather than
      // appending. They do not replace. The batch id is fixed per position, which
      // is the most a loop can promise.
      it('gives every attachment a fixed id', () => {
        expect(attachments.map((step) => step.with?.id)).toEqual([
          'attack-discovery',
          'correlated-alerts-{{ foreach.index }}',
          'analysis-verdict',
        ]);
      });

      // Losing one piece of evidence is not a reason to abandon the review that
      // produced it.
      it('continues past a failed attachment', () => {
        expect(attachments.map((step) => step['on-failure']?.continue)).toEqual([true, true, true]);
      });

      // A re-review lands on the SAME Investigation, so the add above 409s and its
      // verdict is discarded — while the switch, the journal and the run output all
      // act on the NEW one. The evidence attachments keep the first snapshot on
      // purpose; the conclusion is the one that has to follow the analysis.
      describe('refreshing the verdict on a re-review', () => {
        const refresh = stepIn(reviewSteps, 'refresh_verdict');

        // `update` versions rather than overwrites, so the superseded verdict stays
        // in the attachment's history.
        it('updates rather than adding a second verdict attachment', () => {
          expect(refresh?.type).toBe('ai.attachment.update');
        });

        it('targets the attachment the add created', () => {
          expect(refresh?.with?.attachment_id).toBe('analysis-verdict');
        });

        // Only on the 409 path: a first review's add already wrote this. And never
        // for a `failed` verdict: that is the absence of a classification, so it must
        // not supersede one an earlier review already attached.
        it('runs only when the add did not write a completed verdict', () => {
          expect(refresh?.if).toBe(
            "${{ steps.attach_verdict.error != null and steps.resolve_analysis.output.verdict != 'failed' }}"
          );
        });

        // `update` events default to `render_inline: false`, and the timeline draws
        // only inline ones — so without this the refreshed version exists in the API
        // but the analyst keeps seeing the first review's card.
        it('renders the refreshed verdict inline, as the add does', () => {
          expect(refresh?.with?.render_inline).toBe(true);
          expect(refresh?.with?.render_inline).toBe(
            stepIn(reviewSteps, 'attach_verdict')?.with?.render_inline
          );
        });

        // The whole point: the refreshed payload is the one every other consumer of
        // the verdict reads, so it cannot drift from them.
        it('writes the same payload the rest of the review acts on', () => {
          expect(refresh?.with?.data).toEqual(stepIn(reviewSteps, 'attach_verdict')?.with?.data);
        });

        it('refreshes before any lifecycle action is taken', () => {
          expect(reviewStepNames.indexOf('refresh_verdict')).toBeLessThan(
            reviewStepNames.indexOf('apply_verdict')
          );
        });

        // Same reason the add continues: a verdict that could not be recorded is not
        // a reason to abandon the review that produced it.
        it('continues past a failed refresh', () => {
          expect(refresh?.['on-failure']?.continue).toBe(true);
        });

        // Evaluates the authored expressions rather than a copy of them, so an edit to
        // the guard or to the verdict mapping is a failed test, not a comment drift.
        describe('when the analysis fails on a re-review', () => {
          const liquid = createWorkflowLiquidEngine();
          const evaluate = (expression: string, context: Record<string, unknown>): unknown =>
            liquid.evalValueSync(
              expression
                .replace(/^\$?\{\{/, '')
                .replace(/\}\}$/, '')
                .trim(),
              context
            );

          // The verdict `resolve_analysis` produces for a given child result.
          const resolveVerdict = (childOutput: Record<string, unknown> | undefined) =>
            createWorkflowLiquidEngine().parseAndRender(
              asWith(stepIn(reviewSteps, 'resolve_analysis')).verdict,
              {
                consts: review.consts,
                steps: { run_fp_tp_analysis: { output: childOutput } },
              }
            );

          // `error` is set on the 409 path of the add, and absent when the add wrote.
          const refreshRuns = (verdict: string, addError: unknown): unknown =>
            evaluate(String(refresh?.if), {
              consts: review.consts,
              steps: {
                attach_verdict: { error: addError },
                resolve_analysis: { output: { verdict } },
              },
            });
          const CONFLICT = { message: 'Attachment already exists' };

          it.each(['true_positive', 'false_positive', 'inconclusive'])(
            'refreshes the attachment for a completed %s verdict',
            (verdict) => {
              expect(refreshRuns(verdict, CONFLICT)).toBe(true);
            }
          );

          // The issue's scenario: the add 409s because a completed verdict is already
          // attached, and the analysis failed. The attachment must be left untouched.
          it('leaves the completed verdict untouched when the analysis failed', () => {
            expect(refreshRuns('failed', CONFLICT)).toBe(false);
          });

          it('does not refresh when the add wrote the verdict', () => {
            expect(refreshRuns('true_positive', null)).toBe(false);
          });

          // A failed child hands its parent nothing, so every shape of "no verdict"
          // has to resolve to `failed` for the guard to see it.
          it.each([
            ['no output at all', undefined],
            ['an empty output', {}],
            ['an empty verdict', { verdict: '' }],
            ['a null verdict', { verdict: null }],
          ])('resolves %s to the failed verdict and skips the refresh', async (_name, output) => {
            const verdict = await resolveVerdict(output);
            expect(verdict).toBe(review.consts?.failed_verdict);
            expect(refreshRuns(verdict, CONFLICT)).toBe(false);
          });

          it.each(['true_positive', 'false_positive', 'inconclusive'])(
            'passes a completed %s verdict through to the refresh',
            async (completed) => {
              const verdict = await resolveVerdict({ verdict: completed });
              expect(verdict).toBe(completed);
              expect(refreshRuns(verdict, CONFLICT)).toBe(true);
            }
          );

          // The guard compares with a literal because no `if` in these workflows
          // compares against a const. Tying both to `consts.failed_verdict` keeps the
          // literal and the fallback from drifting apart.
          it('compares with the same value the failed fallback uses', () => {
            const failed = review.consts?.failed_verdict;
            expect(failed).toBeDefined();
            expect(refresh?.if).toContain(`steps.resolve_analysis.output.verdict != '${failed}'`);
            expect(asWith(stepIn(reviewSteps, 'resolve_analysis')).verdict).toContain(
              'default: consts.failed_verdict'
            );
          });
        });
      });
    });

    describe('closing the Attack Discovery', () => {
      const closes = ['close_attack_false_positive', 'close_attack_declined'] as const;

      it('closes the attack on exactly two paths', () => {
        expect(
          reviewSteps
            .filter((step) => step.type === 'security.setAttackStatus')
            .map((step) => step.name)
        ).toEqual([...closes]);
      });

      // A reason is recorded only where the analysis actually produced a verdict
      // about the attack. A decline says the escalation was not worth taking, which
      // is not a statement about what the attack IS, so inferring a reason there
      // would attribute a verdict to the analyst that they never gave.
      it.each([
        ['close_attack_false_positive', 'false_positive'],
        ['close_attack_declined', undefined],
      ] as const)('records %s with reason %j', (name, reason) => {
        expect(stepIn(reviewSteps, name)?.with?.reason).toBe(reason);
      });

      // The whole point: an attack being closed says nothing about the detection
      // alerts underneath it.
      it.each(closes)('does not close the correlated detection alerts in %s', (name) => {
        expect(stepIn(reviewSteps, name)?.with?.update_related_alerts).toBe(false);
      });

      it.each(closes)('closes the canonical attack and its same-run siblings in %s', (name) => {
        expect(stepIn(reviewSteps, name)?.with?.ids).toBe(
          '${{ inputs.sibling_attack_discovery_ids | default: consts.no_alert_ids | push: inputs.attack_discovery_id }}'
        );
      });
    });

    describe('Investigation close reasons', () => {
      const closeReasonOf = (name: string) =>
        (stepIn(reviewSteps, name)?.with?.updates as { close_reason?: string })?.close_reason;

      it.each([
        ['close_investigation_false_positive', 'false_positive'],
        ['close_investigation_declined', 'other'],
      ] as const)('closes %s as %s', (name, reason) => {
        expect(closeReasonOf(name)).toBe(reason);
      });

      // An analysis that failed produced no verdict about the attack, and an
      // expired proposal means nobody looked. Neither is grounds for closing.
      it.each(['record_analysis_failure', 'record_decision_lapsed', 'record_forensics_handoff'])(
        'leaves the Investigation open in %s',
        (name) => {
          expect((stepIn(reviewSteps, name)?.with?.updates as { status?: string })?.status).toBe(
            'open'
          );
        }
      );
    });

    describe('the failed analysis arm', () => {
      const verdict =
        (stepIn(reviewSteps, 'record_analysis_failure')?.with?.updates as { verdict?: string })
          ?.verdict ?? '';

      it('states outright that no classification was produced', () => {
        expect(verdict).toContain('NO CLASSIFICATION');
      });

      it('names the review execution that holds the error', () => {
        expect(verdict).toContain('{{ execution.id }}');
      });
    });

    // The decision already landed by the time these run, so a failed bookkeeping
    // write must not fail the run and lose it. The two `security.setAttackStatus`
    // closes are NOT in this list: they are the lifecycle rather than bookkeeping,
    // and they fail the run instead. See 'the attack close is the lifecycle' below.
    it('continues past every post-decision bookkeeping write', () => {
      const postDecision = [
        'close_investigation_false_positive',
        'record_analysis_failure',
        'record_forensics_handoff',
        'close_investigation_declined',
        'record_decision_lapsed',
      ];

      expect(
        postDecision.filter((name) => stepIn(reviewSteps, name)?.['on-failure']?.continue !== true)
      ).toEqual([]);
    });

    // Both closes run AFTER the matching Investigation close, so swallowing a failure
    // here leaves the attack open and the two objects disagreeing on a run the parent
    // counts as `completed`. RFC §9 wants a partial lifecycle transition observable and
    // retryable, which means the run has to end red.
    describe('the attack close is the lifecycle, not bookkeeping', () => {
      const closes = ['close_attack_false_positive', 'close_attack_declined'] as const;
      const fallbackOf = (name: (typeof closes)[number]) =>
        stepIn(reviewSteps, name)?.['on-failure']?.fallback ?? [];

      it.each(closes)('does not continue past a failed %s', (name) => {
        expect(stepIn(reviewSteps, name)?.['on-failure']?.continue).not.toBe(true);
      });

      it.each(closes)('journals the partial transition then fails the run in %s', (name) => {
        expect(fallbackOf(name).map((step) => step.type)).toEqual([
          'workflow.execute',
          'workflow.fail',
        ]);
      });

      // A failed journal note must not mask the failure the fallback exists to report.
      it.each(closes)("continues past a failed journal note inside %s's fallback", (name) => {
        expect(fallbackOf(name)[0]?.['on-failure']?.continue).toBe(true);
      });

      it.each(closes)("names what was left open in %s's journal note", (name) => {
        expect(JSON.stringify(fallbackOf(name)[0]?.with)).toContain('PARTIAL LIFECYCLE TRANSITION');
      });

      it.each(closes)("journals to the Investigation from %s's fallback", (name) => {
        expect(
          (fallbackOf(name)[0]?.with as { 'workflow-id'?: string } | undefined)?.['workflow-id']
        ).toBe(ALERTZERO_JOURNAL_NOTE_WORKFLOW_ID);
      });
    });

    describe('the proposal decision read-back', () => {
      const readback = stepIn(reviewSteps, 'read_proposal_decision');
      const decision = stepIn(reviewSteps, 'record_decision');

      // After a failed action the gate clones the proposal and re-parks, so the id it
      // emits is the live record rather than the one it first created.
      it('reads the proposal the gate created', () => {
        expect(JSON.stringify(readback?.with)).toContain('steps.escalation_gate.output.proposalId');
      });

      // Raw kibana.request is sent verbatim. An unprefixed path 404s in a named
      // space, and the journal then falls back to "unspecified".
      it('reads the proposal in the executing space', () => {
        expect(JSON.stringify(readback?.with)).toContain(
          '/s/{{ workflow.spaceId }}/internal/proposals/{{ steps.escalation_gate.output.proposalId }}'
        );
      });

      // The two axes are what separate a decline from a lapse, so the read-back is no
      // longer load-bearing for the branch — only for the prose that goes with it.
      it('branches on the gate output rather than on the read-back', () => {
        expect(JSON.stringify(decision?.with)).not.toContain('read_proposal_decision');
      });

      it('distinguishes a decline by the decision axis', () => {
        expect(String(decision?.with?.declined)).toContain(
          "steps.escalation_gate.output.decision == 'dismissed'"
        );
      });

      // `aborted` means the gate stopped before its deadline: nobody decided it either, so
      // it takes the expired arm too.
      it.each([
        ['expired', true],
        ['aborted', true],
        ['succeeded', false],
        ['no_action', false],
      ])('distinguishes an expiry by the status axis: %s is %s', (status, expected) => {
        expect(
          createWorkflowLiquidEngine().evalValueSync(
            String(decision?.with?.expired)
              .replace(/^\$\{\{/, '')
              .replace(/\}\}$/, '')
              .trim(),
            { steps: { escalation_gate: { output: { status } } } }
          )
        ).toBe(expected);
      });

      // An approval whose handoff failed reports `approved` + `failed`, which is not
      // a handoff that happened. Reading both axes keeps it out of the approve arm.
      it('requires the action to have run before it counts an approval', () => {
        expect(String(decision?.with?.approved)).toContain(
          "steps.escalation_gate.output.status == 'succeeded'"
        );
      });

      // Losing the prose must not lose the decision that was already made.
      it('continues past a failed read-back', () => {
        expect(readback?.['on-failure']?.continue).toBe(true);
      });

      // The analyst's structured reason goes on as prose. It is NOT relayed to
      // `security.setAttackStatus`: those values describe the proposal, not the
      // attack.
      it.each(['dismissReason', 'rationale'])(
        'records the analyst %s on the Investigation',
        (field) => {
          const verdict = String(
            (
              stepIn(reviewSteps, 'close_investigation_declined')?.with?.updates as {
                verdict?: string;
              }
            )?.verdict
          );

          expect(verdict).toContain(field);
        }
      );

      // A decline is made by a person, but on serverless a person's `decidedBy.username`
      // is an opaque user id too. The proposal card already names the decider by display
      // name, so the verdict does not repeat it.
      it('does not name the decider on a decline, even when decidedBy is present', async () => {
        const verdict = await createWorkflowLiquidEngine().parseAndRender(
          String(
            (
              stepIn(reviewSteps, 'close_investigation_declined')?.with?.updates as {
                verdict?: string;
              }
            )?.verdict
          ),
          {
            steps: {
              read_proposal_decision: {
                output: {
                  decidedBy: { username: SERVICE_ACCOUNT_USERNAME },
                  dismissReason: 'risk_accepted',
                  rationale: 'Known admin tooling.',
                },
              },
            },
          }
        );

        expect(verdict).not.toContain(SERVICE_ACCOUNT_USERNAME);
        expect(verdict).not.toContain('declined by');
        expect(verdict).toBe('Escalation declined as "risk_accepted". Known admin tooling.');
      });
    });
  });

  describe('the forensics handoff escalation', () => {
    const resolve = stepIn(reviewSteps, 'resolve_escalation');
    const handoff = stepIn(reviewSteps, 'record_forensics_handoff');

    it('creates exactly one proposal', () => {
      expect(
        reviewSteps.filter(
          (step) => step.with?.['workflow-id'] === ALERTZERO_CREATE_PROPOSAL_WORKFLOW_ID
        )
      ).toHaveLength(1);
    });

    it('points the gate at the forensics handoff action', async () => {
      const rendered = await createWorkflowLiquidEngine().parseAndRender(
        asInputs(stepIn(reviewSteps, 'escalation_gate')).actionWorkflowId,
        { consts: review.consts }
      );

      expect(rendered.trim()).toBe(ALERTZERO_ACTION_HANDOFF_TO_FORENSICS_WORKFLOW_ID);
    });

    // This workflow's trigger allows 1024 characters, while the proposal step
    // caps titles at 256: forwarding one unbounded fails the escalation for an
    // otherwise valid discovery.
    it('bounds the proposal title it forwards', async () => {
      const rendered = await createWorkflowLiquidEngine().parseAndRender(
        asInputs(stepIn(reviewSteps, 'escalation_gate')).title,
        { inputs: { title: 'A'.repeat(1024) } }
      );

      expect(rendered.length).toBeLessThanOrEqual(256);
    });

    it('installs the action it points at', () => {
      expect(ALERTZERO_ACTION_WORKFLOW_IDS).toContain(
        ALERTZERO_ACTION_HANDOFF_TO_FORENSICS_WORKFLOW_ID
      );
    });

    // The action closes `actionInput` to additional properties, so a key the review
    // sends that the action does not declare fails validation at approval time —
    // after an analyst has already said yes. An exact match is the only safe shape.
    it('sends exactly the keys the action declares', () => {
      const actionInput = forensicsAction.triggers?.[0]?.inputs?.properties?.actionInput;

      expect(Object.keys(resolve?.with?.action_input as Record<string, unknown>).sort()).toEqual(
        Object.keys(actionInput?.properties ?? {}).sort()
      );
    });

    it('closes the action input against keys the action would reject', () => {
      expect(
        forensicsAction.triggers?.[0]?.inputs?.properties?.actionInput?.additionalProperties
      ).toBe(false);
    });

    // These five flow into a knowledge indicator's title, description and attributes,
    // which are persisted and swept by a consumer. The review's own trigger schema
    // bounds every string it takes; the action has to match, or the bound the review
    // enforces is undone by the hop that follows it.
    describe('action input bounds', () => {
      const properties = (forensicsAction.triggers?.[0]?.inputs?.properties?.actionInput
        ?.properties ?? {}) as Record<string, { maxLength?: number; type?: string }>;

      it('bounds every string the handoff accepts', () => {
        expect(
          Object.entries(properties)
            .filter(([, property]) => property.type === 'string' && property.maxLength == null)
            .map(([name]) => name)
        ).toEqual([]);
      });

      // The conversation id bound every `ai.*` step already enforces.
      it('bounds the Investigation id to a conversation id', () => {
        expect(properties.investigation_id?.maxLength).toBe(256);
      });

      it('bounds the attack id to the same length the review takes', () => {
        expect(properties.attack_discovery_id?.maxLength).toBe(
          (
            review.triggers?.[0]?.inputs?.properties?.attack_discovery_id as
              | { maxLength?: number }
              | undefined
          )?.maxLength
        );
      });

      // An `enum` here would fail the handoff outright if #19211's real analysis adds
      // an escalating verdict, and the vocabulary is the review's to own.
      it('does not pin the verdict vocabulary', () => {
        expect(properties.classification).not.toHaveProperty('enum');
      });
    });

    // The knowledge indicator IS the handoff contract. Forensics Watch sweeps for it and
    // reads it without ever calling back, so its type and its attribute names belong to
    // that consumer rather than to this producer.
    describe('the knowledge indicator', () => {
      const ki = stepIn(flatten(forensicsAction.steps), 'write_analyze_endpoint_ki');
      const fields = (ki?.with?.ki ?? {}) as {
        type?: string;
        attributes?: Record<string, string>;
      };

      it('writes it with the Context Engine step the sweep reads', () => {
        expect(ki?.type).toBe('context-engine.createKi');
      });

      it('declares the type the Forensics sweep selects on', () => {
        expect(fields.type).toBe('security.analyze_endpoint');
      });

      // Keyed on the ATTACK, which is the object the request is about and the id the
      // consumer dereferences. Keying on the Investigation is now merely equivalent
      // rather than wrong — kibana-q0t5 made that id a pure function of this one —
      // but it would reach the same place through a second derivation, and only for
      // as long as that stays true.
      it('keys the knowledge indicator on the attack', () => {
        expect(ki?.with?.ki_id).toBe(
          'analyze-endpoint-{{ inputs.actionInput.attack_discovery_id }}'
        );
      });

      it('carries the Attack Discovery alert id the consumer dereferences', () => {
        expect(fields.attributes?.attack_discovery_alert_id).toBe(
          '{{ inputs.actionInput.attack_discovery_id }}'
        );
      });

      it('carries the Investigation the narrative and the report live on', () => {
        expect(fields.attributes?.investigation_id).toBe(
          '{{ inputs.actionInput.investigation_id }}'
        );
      });

      // Every space's `security-investigations` knowledge indicators share one backing
      // index, whose name derives from the AI index id alone, so a consumer cannot
      // resolve either id above without being told which space they belong to.
      it('carries the executing space', () => {
        expect(fields.attributes?.space_id).toBe('{{ workflow.spaceId }}');
      });

      it('requests the handoff as pending', () => {
        expect(fields.attributes?.status).toBe('pending');
      });
    });

    describe('autoApprove', () => {
      const evaluateAutoApprove = (output: Record<string, string>): unknown =>
        createWorkflowLiquidEngine().evalValueSync(
          String(resolve?.with?.auto_approve)
            .replace(/^\$\{\{/, '')
            .replace(/\}\}$/, '')
            .trim(),
          { steps: { resolve_context: { output } } }
        );

      // The two verdicts that reach the gate propose the SAME handoff, so autonomy has
      // to answer both the same way. Gating one and not the other would make a single
      // dial position mean two different things.
      it.each(['true_positive', 'inconclusive'])(
        'auto-approves a %s at supervised autonomy',
        (verdict) => {
          expect(evaluateAutoApprove({ autonomy: 'supervised', verdict })).toBe(true);
        }
      );

      it.each(['true_positive', 'inconclusive'])('gates a %s at manual autonomy', (verdict) => {
        expect(evaluateAutoApprove({ autonomy: 'manual', verdict })).toBe(false);
      });

      // The pair the Worker offers. `assisted` sits between them and would mean the same
      // thing as `manual` here, so it is not exposed — a regression that reintroduced it
      // would give an analyst a level that changes nothing.
      it('offers exactly the two autonomy levels the gate can distinguish', () => {
        expect(review.triggers?.[0]?.inputs?.properties?.autonomy?.enum).toEqual([
          'manual',
          'supervised',
        ]);
      });

      it('declares the action irreversible, since no forensics run can be recalled', () => {
        expect(forensicsMetadata.reversible).toBe(false);
      });

      // `always-gate` here would make `supervised` identical to `manual`, which is the
      // whole distinction the two-level dial exists to draw.
      it('defers the action to the caller autonomy level', () => {
        expect(forensicsMetadata.approvalPolicy).toBe('autonomy-dependent');
      });
    });

    describe('the approve branch', () => {
      it('runs only on approval', () => {
        expect(handoff?.if).toContain('steps.record_decision.output.approved == true');
      });

      // Forensics Watch writes its report into this Investigation, so closing it
      // would delete the thing the handoff exists to produce, and closing the attack
      // would contradict a run that is about to start.
      it('leaves the Investigation open for the forensics report', () => {
        expect((handoff?.with?.updates as { status?: string })?.status).toBe('open');
      });

      // On an auto-approval `decidedBy.username` is the Worker's service-account id,
      // which on serverless is an opaque UIAM id. The proposal card already shows who
      // decided, so the verdict does not repeat it.
      it('does not name the decider, even when decidedBy is present', async () => {
        const verdict = await createWorkflowLiquidEngine().parseAndRender(
          String((handoff?.with?.updates as { verdict?: string })?.verdict),
          {
            inputs: { attack_discovery_id: AN_ATTACK_ID },
            steps: {
              read_proposal_decision: {
                output: { decidedBy: { username: SERVICE_ACCOUNT_USERNAME } },
              },
            },
          }
        );

        expect(verdict).not.toContain(SERVICE_ACCOUNT_USERNAME);
        expect(verdict).not.toContain('approved by');
        expect(verdict).toBe(
          `Handed off to Forensics Watch. Knowledge indicator analyze-endpoint-${AN_ATTACK_ID}. This Investigation stays open for the forensics report.`
        );
      });

      it('closes nothing', () => {
        const closing = reviewSteps.filter(
          (step) =>
            step.type === 'security.setAttackStatus' && String(step.if).includes('approved == true')
        );

        expect(closing).toEqual([]);
      });
    });
  });

  // A false positive leaves the Worker's queue at the verdict: acknowledged, and
  // tagged `az:ad_fp_chain`. A true positive or inconclusive waits for the gate,
  // because that decision picks the tag. Generation looks back one schedule
  // interval plus a minute, so a parked gate is not re-read.
  describe('retiring the correlated alerts', () => {
    // Every write, in order, between `resolve_alert_retirement` and `escalation_gate`.
    const retireSteps = [
      'tag_correlated_alerts',
      'acknowledge_correlated_alerts',
      'verify_alerts_retired',
      'resolve_alerts_retired',
      'journal_alerts_retired',
    ] as const;
    const writes = ['tag_correlated_alerts', 'acknowledge_correlated_alerts'] as const;
    const alertWriteTypes = [
      'security.setAlertTags',
      'security.setAlertStatus',
      'kibana.SetAlertsStatus',
    ];
    const retried = [
      'tag_correlated_alerts',
      'acknowledge_correlated_alerts',
      'verify_alerts_retired',
    ] as const;
    const topLevelNames = review.steps.map((step) => step.name);
    const generation = parse(
      ALERTZERO_ATTACK_DISCOVERY_BATCHED_GENERATION_WORKFLOW.yaml
    ) as YamlWorkflow;

    const stripExpression = (expression: unknown): string =>
      String(expression)
        .replace(/^\$\{\{/, '')
        .replace(/\}\}$/, '')
        .trim();

    const evaluateIf = (name: string, context: Record<string, unknown>): unknown =>
      createWorkflowLiquidEngine().evalValueSync(
        stripExpression(stepIn(reviewSteps, name)?.if),
        context
      );

    const retireFlagContext = (retire: boolean) => ({
      steps: { resolve_alert_retirement: { output: { retire } } },
    });

    const retirementContext = (verdict: string, escalate: boolean, alertIds?: string[]) => ({
      steps: {
        resolve_analysis: { output: { verdict } },
        resolve_escalation: { output: { escalate } },
      },
      inputs: alertIds === undefined ? {} : { alert_ids: alertIds },
    });

    const evaluateRetire = (context: Record<string, unknown>): unknown =>
      createWorkflowLiquidEngine().evalValueSync(
        stripExpression(stepIn(reviewSteps, 'resolve_alert_retirement')?.with?.retire),
        context
      );

    const renderRetirementTag = (verdict: string): Promise<string> =>
      createWorkflowLiquidEngine().parseAndRender(
        String(stepIn(reviewSteps, 'resolve_alert_retirement')?.with?.tag),
        {
          consts: review.consts,
          steps: { resolve_analysis: { output: { verdict } } },
        }
      );

    const evaluateResolved = (field: string, context: Record<string, unknown>): unknown =>
      createWorkflowLiquidEngine().evalValueSync(
        stripExpression(stepIn(reviewSteps, 'resolve_alerts_retired')?.with?.[field]),
        context
      );

    const renderJournal = (
      retired: Record<string, unknown>,
      tag = 'az:ad_correlated'
    ): Promise<string> =>
      createWorkflowLiquidEngine().parseAndRender(
        asInputs(stepIn(reviewSteps, 'journal_alerts_retired')).message,
        {
          consts: review.consts,
          execution: { id: 'review-exec-1' },
          steps: {
            resolve_alert_retirement: { output: { tag } },
            resolve_alerts_retired: { output: retired },
          },
        }
      );

    const queryFilters = (name: string) =>
      ((stepIn(reviewSteps, name)?.with?.query as { bool?: { filter?: unknown[] } })?.bool
        ?.filter ?? []) as unknown[];

    it('uses the az:ad_correlated and az:ad_fp_chain tags', () => {
      expect(review.consts?.ad_correlated_tag).toBe('az:ad_correlated');
      expect(review.consts?.ad_fp_chain_tag).toBe('az:ad_fp_chain');
    });

    it('tags with the tags batched generation excludes', () => {
      const retrieve = stepIn(flatten(generation.steps), 'retrieve_alert_ids');
      const mustNot = (retrieve?.with?.filter as { bool?: { must_not?: unknown[] } })?.bool
        ?.must_not;

      expect(mustNot).toContainEqual({
        terms: {
          'kibana.alert.workflow_tags': [
            review.consts?.ad_correlated_tag,
            review.consts?.ad_fp_chain_tag,
          ],
        },
      });
    });

    it.each([
      ['tag_correlated_alerts', 'security.setAlertTags'],
      ['acknowledge_correlated_alerts', 'kibana.SetAlertsStatus'],
      ['verify_alerts_retired', 'elasticsearch.search'],
      ['resolve_alerts_retired', 'data.set'],
      ['journal_alerts_retired', 'workflow.execute'],
    ] as const)('implements %s as a real %s step', (name, type) => {
      expect(stepIn(reviewSteps, name)?.type).toBe(type);
    });

    // A false positive retires here, before the gate it does not take. The tag
    // comes first, because it is what keeps the alerts out of the next run and so
    // must not depend on the status write. A true positive or inconclusive skips
    // these steps and is tagged when the gate ends.
    it('runs in order after the escalation is resolved and before the gate', () => {
      const order = [
        'resolve_escalation',
        'resolve_alert_retirement',
        ...retireSteps,
        'escalation_gate',
      ].map((name) => topLevelNames.indexOf(name));

      expect(order).not.toContain(-1);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
    });

    // The false-positive verdict write, then the gate: a false-positive dismissal,
    // any other dismissal, and an approved handoff.
    it('writes to the alerts only at a false-positive verdict and when the gate ends', () => {
      expect(
        reviewSteps.filter((step) => alertWriteTypes.includes(step.type)).map((step) => step.name)
      ).toEqual([
        ...writes,
        'tag_dismissed_false_positive',
        'tag_dismissed_other',
        'acknowledge_dismissed',
        'tag_approved_handoff',
        'acknowledge_approved_handoff',
      ]);
    });

    it.each(retireSteps)('runs %s when the alerts are retired', (name) => {
      expect(evaluateIf(name, retireFlagContext(true))).toBe(true);
    });

    it.each(retireSteps)('skips %s when the alerts are not retired', (name) => {
      expect(evaluateIf(name, retireFlagContext(false))).toBe(false);
    });

    it.each(['true_positive', 'inconclusive'])('leaves an escalated %s for the gate', (verdict) => {
      expect(evaluateRetire(retirementContext(verdict, true, ['alert-1']))).toBe(false);
    });

    it('retires a false positive that has alerts', () => {
      expect(evaluateRetire(retirementContext('false_positive', false, ['alert-1']))).toBe(true);
    });

    it.each(['failed', 'unexpected'])('does not retire a %s verdict', (verdict) => {
      expect(evaluateRetire(retirementContext(verdict, false, ['alert-1']))).toBe(false);
    });

    // The tag write rejects an empty id list.
    it.each([
      ['an escalation', 'true_positive', true],
      ['a false positive', 'false_positive', false],
    ] as const)('does not retire %s given no alerts', (_label, verdict, escalate) => {
      expect(evaluateRetire(retirementContext(verdict, escalate, []))).toBe(false);
      expect(evaluateRetire(retirementContext(verdict, escalate))).toBe(false);
    });

    it('tags the review alerts and the fingerprint continuations', () => {
      const tagStep = asWith(stepIn(reviewSteps, 'tag_correlated_alerts')) as Record<
        string,
        unknown
      >;

      expect(tagStep.alert_ids).toBe('${{ steps.resolve_retire_alert_ids.output.alert_ids }}');
      expect(tagStep.tags_to_add).toEqual(['{{ steps.resolve_alert_retirement.output.tag }}']);
      expect(tagStep.tags_to_remove).toBeUndefined();
    });

    it.each(['false_positive', 'true_positive', 'inconclusive'])(
      'resolves the verdict tag to az:ad_fp_chain for %s',
      async (verdict) => {
        expect(await renderRetirementTag(verdict)).toBe('az:ad_fp_chain');
      }
    );

    // The status script drops `workflow_reason`, so acknowledging a closed alert would
    // reopen it and lose its close reason. By query, the status check and the write are
    // one update-by-query: an alert closed before it starts does not match, and one closed
    // while it runs is a version conflict, which `conflicts: proceed` skips.
    describe('acknowledging only open alerts', () => {
      const acknowledge = stepIn(reviewSteps, 'acknowledge_correlated_alerts');

      it('acknowledges by query, never by id', () => {
        expect(acknowledge?.type).toBe('kibana.SetAlertsStatus');
        expect(acknowledge?.with?.status).toBe('acknowledged');
        expect(acknowledge?.with?.signal_ids).toBeUndefined();
      });

      it('targets exactly the correlated alerts', () => {
        expect(queryFilters('acknowledge_correlated_alerts')).toContainEqual({
          ids: { values: '${{ steps.resolve_retire_alert_ids.output.alert_ids }}' },
        });
      });

      it('matches only the alerts that are still open', () => {
        expect(queryFilters('acknowledge_correlated_alerts')).toContainEqual({
          term: { 'kibana.alert.workflow_status': 'open' },
        });
      });

      // `abort` would fail the step on a conflict, and the retry would then re-send it.
      it('skips an alert changed mid-flight instead of failing', () => {
        expect(acknowledge?.with?.conflicts).toBe('proceed');
      });

      it('bounds the write well below the transport default', () => {
        expect(acknowledge?.timeout).toBe('60s');
      });
    });

    describe('reading the alerts back', () => {
      const verify = stepIn(reviewSteps, 'verify_alerts_retired');
      const aggregations = (verify?.with?.aggregations ?? {}) as Record<
        string,
        { filter?: { term?: Record<string, string> } }
      >;

      it('reads back exactly the correlated alerts', () => {
        expect(asWith(verify).index).toBe('.alerts-security.alerts-{{ workflow.spaceId }}');
        expect(verify?.with?.query).toEqual({
          ids: { values: '${{ steps.resolve_retire_alert_ids.output.alert_ids }}' },
        });
      });

      it.each([
        ['tagged', 'kibana.alert.workflow_tags', '{{ steps.resolve_alert_retirement.output.tag }}'],
        ['open', 'kibana.alert.workflow_status', 'open'],
        ['acknowledged', 'kibana.alert.workflow_status', 'acknowledged'],
        ['closed', 'kibana.alert.workflow_status', 'closed'],
      ])('counts the %s alerts', (name, field, value) => {
        expect(aggregations[name]?.filter?.term).toEqual({ [field]: value });
      });

      const readBack = {
        steps: {
          verify_alerts_retired: {
            output: {
              hits: { total: { value: 4 }, hits: [] },
              aggregations: {
                tagged: { doc_count: 4 },
                open: { doc_count: 0 },
                acknowledged: { doc_count: 3 },
                closed: { doc_count: 1 },
              },
            },
          },
          resolve_retire_alert_ids: { output: { alert_ids: ['a', 'b', 'c', 'd'] } },
        },
        inputs: { alert_ids: ['a', 'b', 'c', 'd'] },
      };

      it.each([
        ['read', true],
        ['requested', 4],
        ['tagged', 4],
        ['open', 0],
        ['acknowledged', 3],
        ['closed', 1],
      ])('resolves %s from the read-back', (field, value) => {
        expect(evaluateResolved(field, readBack)).toBe(value);
      });

      it('counts the sibling attacks in the retirement', () => {
        expect(
          evaluateResolved('requested', {
            steps: {
              resolve_retire_alert_ids: { output: { alert_ids: ['a', 'b', 'c'] } },
            },
          })
        ).toBe(3);
      });

      it('unions the review alerts with the fingerprint continuations', () => {
        expect(
          createWorkflowLiquidEngine().evalValueSync(
            stripExpression(stepIn(reviewSteps, 'resolve_retire_alert_ids')?.with?.alert_ids),
            {
              inputs: { alert_ids: ['a', 'b'], sibling_alert_ids: ['c'] },
              steps: { resolve_chain_alert_ids: { output: { alert_ids: ['b', 'd'] } } },
            }
          )
        ).toEqual(['a', 'b', 'c', 'd']);
      });

      it('marks a failed read-back as unread', () => {
        expect(
          evaluateResolved('read', {
            steps: { verify_alerts_retired: { error: { type: 'Error' } } },
            inputs: { alert_ids: ['a'] },
          })
        ).toBe(false);
      });
    });

    // Bookkeeping, not the lifecycle: nothing here may cancel the escalation.
    it.each(retried)('retries %s and then continues', (name) => {
      const onFailure = stepIn(reviewSteps, name)?.['on-failure'];

      expect(onFailure?.retry?.['max-attempts']).toBe(3);
      expect(onFailure?.continue).toBe(true);
    });

    it('continues past a failed journal note', () => {
      expect(stepIn(reviewSteps, 'journal_alerts_retired')?.['on-failure']?.continue).toBe(true);
    });

    // The note reports the alerts as read back, because a write can return 200 and
    // change nothing.
    describe('the journal note', () => {
      const retired = (overrides: Record<string, unknown> = {}) => ({
        read: true,
        requested: 4,
        tagged: 4,
        open: 0,
        acknowledged: 4,
        closed: 0,
        ...overrides,
      });

      it('reports every alert tagged and acknowledged', async () => {
        const rendered = await renderJournal(retired());

        expect(rendered).toContain(
          'Tagged 4 of 4 correlated detection alert(s) az:ad_correlated, so later Worker runs skip them.'
        );
        expect(rendered).toContain('Acknowledged: 4.');
        expect(rendered).not.toContain('review-exec-1');
      });

      it('names the false-positive chain tag', async () => {
        const rendered = await renderJournal(retired(), 'az:ad_fp_chain');

        expect(rendered).toContain(
          'Tagged 4 of 4 correlated detection alert(s) az:ad_fp_chain, so later Worker runs skip them.'
        );
        expect(rendered).toContain('Acknowledged: 4.');
      });

      it('says later runs may correlate the untagged alerts again', async () => {
        const rendered = await renderJournal(retired({ tagged: 1 }));

        expect(rendered).toContain('Tagged 1 of 4');
        expect(rendered).toContain('later Worker runs may correlate the other 3 again');
        expect(rendered).toContain('review-exec-1');
      });

      it('names alerts left closed rather than acknowledged', async () => {
        const rendered = await renderJournal(retired({ acknowledged: 3, closed: 1 }));

        expect(rendered).toContain('Acknowledged: 3; already closed and left as they were: 1.');
      });

      it('names alerts the acknowledge did not reach', async () => {
        const rendered = await renderJournal(retired({ acknowledged: 0, open: 4 }));

        expect(rendered).toContain('still open, because acknowledging them did not land: 4');
        expect(rendered).toContain('review-exec-1');
      });

      it('says the outcome is unknown when the read-back failed', async () => {
        const rendered = await renderJournal(retired({ read: false }));

        expect(rendered).toContain('Could not read the 4 correlated detection alert(s) back');
        expect(rendered).not.toContain('Tagged');
        expect(rendered).toContain('review-exec-1');
      });

      // An internal failure's message would land in the Investigation, where every
      // later agent round reads it as user input.
      it('never relays an error', () => {
        expect(asInputs(stepIn(reviewSteps, 'journal_alerts_retired')).message).not.toContain(
          '.error'
        );
      });
    });
  });

  describe('handoff contracts', () => {
    // `workflow.execute` resolves to the child's `context.output`, so a child without an
    // explicit `workflow.output` step hands its parent nothing.
    it('review emits an explicit workflow.output', () => {
      expect(reviewSteps.filter((step) => step.type === 'workflow.output')).toHaveLength(1);
    });

    // `status` must be a literal, so the worker ends failed or completed through one step each.
    it('worker emits an explicit workflow.output, failed or completed', () => {
      expect(
        workerSteps
          .filter((step) => step.type === 'workflow.output')
          .map((step) => [step.name, step.status])
      ).toEqual([
        ['emit_failed_result', 'failed'],
        ['emit_result', 'completed'],
      ]);
    });

    it.each(['alerts_analyzed', 'attacks_generated', 'reviews_requested'])(
      'reports %s so a caller can tell an empty run from a failed one',
      (name) => {
        expect((worker.outputs ?? []).map((output) => output.name)).toContain(name);
      }
    );

    // The editor type-checks `workflow.output` `with:` source text, so a
    // `type: number` field cannot be filled with `"${{ ... }}"`.
    it.each(['alerts_analyzed', 'attacks_generated', 'reviews_requested'])(
      'declares %s as a string so the templated emit passes editor type checks',
      (name) => {
        expect((worker.outputs ?? []).find((output) => output.name === name)?.type).toBe('string');
      }
    );

    // `${{ }}` keeps the Liquid value's type. Runtime output validation then
    // rejects a number against `type: string`. `{{ }}` stringifies so the
    // emitted value matches the declared schema.
    it.each(['alerts_analyzed', 'attacks_generated', 'reviews_requested'])(
      'stringifies %s in emit_result so runtime matches the string output schema',
      (name) => {
        expect(stepIn(workerSteps, 'emit_result')?.with?.[name]).toEqual(
          expect.stringMatching(/^\{\{/)
        );
      }
    );

    it('echoes the schedule interval so a run records the cadence that launched it', () => {
      expect(stepIn(workerSteps, 'emit_result')?.with?.schedule_interval).toContain(
        'inputs.schedule_interval'
      );
    });

    it('reports the generation execution_uuids so a run can be traced to its discoveries', () => {
      expect((worker.outputs ?? []).map((output) => output.name)).toContain('execution_uuids');
    });

    // The Attack Discovery generation ids from the generation step, not this
    // workflow's execution id: each keys the AD generations API and the persisted
    // discoveries of its batch. Plural because generation is batched 1:N.
    it('takes execution_uuids from the generation step rather than the workflow execution', () => {
      expect(stepIn(workerSteps, 'emit_result')?.with?.execution_uuids).toContain(
        'steps.run_generation.output.execution_uuids'
      );
    });

    it.each(['investigation_opened', 'title', 'verdict'])('returns %s from each review', (name) => {
      expect((review.outputs ?? []).map((output) => output.name)).toContain(name);
    });

    // Sourced from the guard rather than from the create: the create now continues
    // past the 409 a re-review produces, so its output is empty on exactly the runs
    // where the Investigation does exist. `verify_investigation` has no `on-failure`,
    // so reaching `emit_result` at all means the read succeeded. The value does not
    // depend on the verdict or on autonomy — the Investigation is opened before
    // either is known.
    it('asserts investigation_opened from the Investigation it verified', () => {
      expect(stepIn(reviewSteps, 'emit_result')?.with?.investigation_opened).toBe(
        '${{ steps.verify_investigation.output.metadata != null }}'
      );
    });

    it.each(['attack_discovery_id', 'investigation_id', 'proposal_status', 'proposal_decision'])(
      'returns %s from each review so the worker can trace what it did',
      (name) => {
        expect((review.outputs ?? []).map((output) => output.name)).toContain(name);
      }
    );
  });

  describe('input bounds', () => {
    it.each([
      ['worker', worker],
      ['review', review],
      ['journal note', journalNote],
    ])('%s declares at least one input', (_name, workflow) => {
      expect(Object.keys(workflow.triggers?.[0]?.inputs?.properties ?? {}).length).toBeGreaterThan(
        0
      );
    });

    it.each([
      ['worker', worker],
      ['review', review],
      ['journal note', journalNote],
    ])('%s bounds every free-text input', (_name, workflow) => {
      const props = workflow.triggers?.[0]?.inputs?.properties ?? {};
      // A closed enum is inherently bounded; anything else needs an explicit maxLength.
      const unbounded = Object.entries(props)
        .filter(([, schema]) => schema.type === 'string' && !schema.maxLength && !schema.enum)
        .map(([name]) => name);

      expect(unbounded).toEqual([]);
    });

    it.each([
      ['worker', worker],
      ['review', review],
      ['journal note', journalNote],
    ])('%s stays manual-only so the Watch Floor worker owns the schedule', (_name, workflow) => {
      expect((workflow.triggers ?? []).map((trigger) => trigger.type)).toEqual(['manual']);
    });
  });

  describe('the Investigation journal helper', () => {
    const append = stepIn(journalNoteSteps, 'append_note');

    it('persists a user_message without running the agent, named after the calling Worker', () => {
      expect(append?.type).toBe('ai.conversation.add_user_message');
      expect(append?.with).toEqual({
        conversation_id: '{{ inputs.conversation_id }}',
        message: '{{ inputs.message }}',
        author_name: '{{ inputs.author_name | default: workflow.name }}',
      });
    });

    it('continues when the note fails', () => {
      expect(append?.['on-failure']?.continue).toBe(true);
    });

    it('is installed with the Attack Discovery workflows so Review can execute it', () => {
      expect(ALERTZERO_ATTACK_DISCOVERY_WORKFLOW_IDS).toContain(ALERTZERO_JOURNAL_NOTE_WORKFLOW_ID);
    });
  });

  describe('the Investigation journal', () => {
    const reviewJournal = journalExecutes(reviewSteps);

    const INFLECTIONS = [
      'journal_review_started',
      'journal_related_investigation',
      'journal_evidence_attached',
      'journal_impact_recorded',
      'journal_analysis_started',
      'journal_analysis_finished',
      'journal_fp_closed',
      'journal_attack_status_false_positive',
      'journal_analysis_failed',
      'journal_alerts_retired',
      'journal_decision_recorded',
      'journal_attack_status_declined',
    ] as const;

    // Not inflections: these live in the two lifecycle closes' fallbacks and only run
    // when the attack could not be closed after its Investigation already was.
    const LIFECYCLE_FAILURE_NOTES: string[] = [
      'journal_attack_status_false_positive_failed',
      'journal_attack_status_declined_failed',
    ];

    const isFailureNote = (name: string) => LIFECYCLE_FAILURE_NOTES.includes(name);

    it('points journal executes at the helper id', () => {
      expect(reviewJournal.length).toBeGreaterThan(0);
      expect(
        reviewJournal.every(
          (step) => step.with?.['workflow-id'] === ALERTZERO_JOURNAL_NOTE_WORKFLOW_ID
        )
      ).toBe(true);
    });

    it('renders a built-in account link without calling the earlier investigation a false positive', () => {
      const inputs = stepIn(reviewSteps, 'journal_related_investigation')?.with?.inputs as
        | { message?: string }
        | undefined;
      const rendered = createWorkflowLiquidEngine().parseAndRenderSync(String(inputs?.message), {
        inputs: {
          related_link_reason: 'builtin_account',
          related_investigation_id: 'inv-1',
        },
      });

      expect(rendered.replace(/\s+/g, ' ').trim()).toBe(
        'This attack shares only a built-in account on the same host with Investigation inv-1 and does not share its alerts. It is reviewed on its own.'
      );
    });

    it.each([
      [
        'false_positive',
        'This attack matches closed false-positive Investigation inv-1. It is reviewed on its own.',
      ],
      ['closed', 'This attack matches closed Investigation inv-1. It is reviewed on its own.'],
      [
        'proposal_expired',
        'This attack matches Investigation inv-1, whose forensics proposal expired with no decision. It is reviewed on its own.',
      ],
      [
        'analysis_failed',
        'This attack matches Investigation inv-1, whose analysis failed. It is reviewed on its own.',
      ],
    ] as const)(
      'renders the %s link without claiming the alerts are unshared',
      (reason, expected) => {
        const inputs = stepIn(reviewSteps, 'journal_related_investigation')?.with?.inputs as
          | { message?: string }
          | undefined;
        const rendered = createWorkflowLiquidEngine().parseAndRenderSync(String(inputs?.message), {
          inputs: { related_link_reason: reason, related_investigation_id: 'inv-1' },
        });

        expect(rendered.replace(/\s+/g, ' ').trim()).toBe(expected);
        expect(rendered).not.toContain('does not share its alerts');
      }
    );

    // `aborted` takes the expired arm, but the note names it, as the proposal card does.
    it.each([
      ['expired', 'The escalation proposal expired with no decision.'],
      ['aborted', 'The escalation proposal was aborted: its gate stopped before the deadline.'],
    ])('records a %s escalation gate in its own words', (status, expected) => {
      const inputs = stepIn(reviewSteps, 'journal_decision_recorded')?.with?.inputs as
        | { message?: string }
        | undefined;
      const rendered = createWorkflowLiquidEngine().parseAndRenderSync(String(inputs?.message), {
        steps: {
          escalation_gate: { output: { status } },
          record_decision: { output: { approved: false, declined: false, expired: true } },
        },
      });

      expect(rendered.trim()).toBe(expected);
    });

    it('renders a missed attach without calling the earlier investigation a false positive', () => {
      const inputs = stepIn(reviewSteps, 'journal_related_investigation')?.with?.inputs as
        | { message?: string }
        | undefined;
      const rendered = createWorkflowLiquidEngine().parseAndRenderSync(String(inputs?.message), {
        inputs: { related_link_reason: 'investigation_missing', related_investigation_id: 'inv-1' },
      });

      expect(rendered.replace(/\s+/g, ' ').trim()).toBe(
        'Failed to attach this attack to Investigation inv-1. That Investigation was not available after waiting 15 minutes, so this attack is reviewed on its own.'
      );
      expect(rendered).not.toContain('false positive');
    });

    it('calls the journal helper at each agreed inflection', () => {
      expect(reviewJournal.map((step) => step.name).filter((name) => !isFailureNote(name))).toEqual(
        [...INFLECTIONS]
      );
    });

    it('journals both partial lifecycle transitions', () => {
      expect(reviewJournal.map((step) => step.name).filter(isFailureNote)).toEqual(
        LIFECYCLE_FAILURE_NOTES
      );
    });

    it.each(INFLECTIONS)('continues past a failed %s note', (name) => {
      expect(stepIn(reviewSteps, name)?.['on-failure']?.continue).toBe(true);
    });

    it('journals review started after the Investigation is verified', () => {
      expect(reviewStepNames.indexOf('journal_review_started')).toBeGreaterThan(
        reviewStepNames.indexOf('verify_investigation')
      );
    });

    it('journals review started before evidence attaches', () => {
      expect(reviewStepNames.indexOf('journal_review_started')).toBeLessThan(
        reviewStepNames.indexOf('attach_discovery')
      );
    });

    it('journals evidence after the alerts are attached', () => {
      expect(reviewStepNames.indexOf('journal_evidence_attached')).toBeGreaterThan(
        reviewStepNames.indexOf('attach_alerts')
      );
    });

    // An alert batch can fail its add and continue, so the note distinguishes the
    // discovery `verify_evidence` guarantees from the batches nothing checked.
    it('does not claim the alert batches landed', () => {
      expect(JSON.stringify(stepIn(reviewSteps, 'journal_evidence_attached')?.with)).toContain(
        'Attempted attachment of'
      );
    });

    it('journals analysis start before the FP/TP stub', () => {
      expect(reviewStepNames.indexOf('journal_analysis_started')).toBeLessThan(
        reviewStepNames.indexOf('run_fp_tp_analysis')
      );
    });

    it('journals analysis finished after the verdict attachment', () => {
      expect(reviewStepNames.indexOf('journal_analysis_finished')).toBeGreaterThan(
        reviewStepNames.indexOf('attach_verdict')
      );
    });

    it('does not add a HITL gate beyond the escalate proposal', () => {
      expect(reviewSteps.filter((step) => step.type === 'waitForApproval')).toEqual([]);
    });

    it('does not use per-event text attachments as fake comments', () => {
      expect(
        reviewSteps
          .filter((step) => step.type === 'ai.attachment.add' && step.with?.type === 'text')
          .map((step) => step.name)
      ).toEqual([]);
    });

    it('does not journal from the worker or the Watch Floor', () => {
      expect([...journalExecutes(workerSteps), ...journalExecutes(floorSteps)]).toEqual([]);
    });
  });

  describe('the forensics handoff journal', () => {
    const ki = stepIn(forensicsSteps, 'write_analyze_endpoint_ki');
    const fallback = ki?.['on-failure']?.fallback ?? [];

    it('journals after a successful knowledge indicator write', () => {
      const names = forensicsAction.steps.map((step) => step.name);

      expect(names.indexOf('journal_handoff_succeeded')).toBeGreaterThan(
        names.indexOf('write_analyze_endpoint_ki')
      );
    });

    it('journals a KI failure then fails the proposal', () => {
      expect(fallback.map((step) => step.name)).toEqual(['journal_handoff_failed', 'fail_handoff']);
    });

    // A child workflow started without `run-as-mode: inherit` runs as the original request,
    // not as the Worker's service account that runs this action on auto-approval.
    it.each(['journal_handoff_succeeded', 'journal_handoff_failed'])(
      'writes %s as a step, so it runs as this action and names the Worker',
      (name) => {
        const note = stepIn([...forensicsAction.steps, ...fallback], name);

        expect(note?.type).toBe('ai.conversation.add_user_message');
        expect(note?.with).toMatchObject({
          author_name: '{{ consts.author_name }}',
          conversation_id: '{{ inputs.actionInput.investigation_id }}',
        });
        expect(note?.['on-failure']).toEqual({ continue: true });
      }
    );

    it('fails the handoff after journaling the KI error', () => {
      expect(stepIn(fallback, 'fail_handoff')?.type).toBe('workflow.fail');
    });

    // The step error is an object. Interpolating it stringifies to "[object Object]";
    // the gate stores this rendered message as the proposal's previousExecutionError.
    it('renders the knowledge indicator error message on the proposal failure', () => {
      const cause =
        'action [indices:admin/auto_create] is unauthorized for user [editor] on indices [ai-index-idx-security-investigations]';
      const rendered = createWorkflowLiquidEngine().parseAndRenderSync(
        String(stepIn(fallback, 'fail_handoff')?.with?.message),
        {
          steps: {
            write_analyze_endpoint_ki: {
              error: { type: 'security_exception', message: cause },
            },
          },
        }
      );

      expect(rendered).toBe(`Forensics handoff failed: knowledge indicator write failed. ${cause}`);
    });

    it('renders the same knowledge indicator error message in the journal note', () => {
      const cause =
        'action [indices:admin/auto_create] is unauthorized for user [editor] on indices [ai-index-idx-security-investigations]';
      const inputs = stepIn(fallback, 'journal_handoff_failed')?.with as
        | { message?: string }
        | undefined;
      const rendered = createWorkflowLiquidEngine().parseAndRenderSync(String(inputs?.message), {
        steps: {
          write_analyze_endpoint_ki: {
            error: { type: 'security_exception', message: cause },
          },
        },
      });

      expect(rendered).toBe(`Forensics handoff failed: knowledge indicator write failed. ${cause}`);
    });

    it('caps an oversized knowledge indicator error in the journal note', () => {
      const inputs = stepIn(fallback, 'journal_handoff_failed')?.with as
        | { message?: string }
        | undefined;
      const rendered = createWorkflowLiquidEngine().parseAndRenderSync(String(inputs?.message), {
        steps: {
          write_analyze_endpoint_ki: {
            error: { type: 'security_exception', message: 'x'.repeat(10_000) },
          },
        },
      });

      expect(rendered.length).toBeLessThan(2100);
    });
  });

  // The derived id makes a concurrent re-review harmless for the Investigation — one
  // create wins and the other 409s onto it — but not for the gate: both runs would
  // reach `escalation_gate` and raise a proposal against the same Investigation. The
  // key is per attack, so this serializes one attack's reviews, never two attacks.
  //
  // A literal input value resolves here, unlike a TEMPLATED input value or a
  // Liquid-rendered input default: the key is evaluated before inputs are rendered
  // and persisted, and the runner passes this id already rendered. An unresolvable
  // key evaluates to null, which disables the policy rather than collapsing every
  // attack onto one group.
  it('serializes reviews of the same attack', () => {
    expect(review.settings?.concurrency?.key).toBe(
      'attack-discovery-review-{{ inputs.attack_discovery_id }}'
    );
  });

  // `drop`, not `cancel-in-progress`: the in-flight review may already be holding an
  // analyst's decision window open, and the newer run has nothing to add — it is the
  // same attack.
  it('drops a second review of an attack already under review', () => {
    expect(review.settings?.concurrency?.strategy).toBe('drop');
  });

  it('allows one review per attack at a time', () => {
    expect(review.settings?.concurrency?.max).toBe(1);
  });

  // The workflow timeout is wall-clock from `startedAt`, so the time the escalation
  // gate parks for counts against it. At the 6h default a gated review is killed
  // under the analyst, leaving the Investigation open and the proposal dangling — and
  // dispatch never hands that attack out again. This has to clear the gate's own
  // `168h` ceiling, which covers a 72h decision window plus a second full 72h for a
  // proposal re-parked on a denial or a failed action. Same 176h as the rule tuning
  // review.
  it('outlives the analyst decision window the escalation gate parks for', () => {
    expect(review.settings?.timeout).toBe('176h');
  });

  // Generation of a full scan can run about 8h20m on a slow day. The engine default
  // is 6h, and a workflow timeout cancels the child this run is waiting on, so review
  // dispatch never starts. 12h covers that scan and still ends before the next 24h
  // schedule. Reviews are dispatched detached, so this budget is not waiting on a
  // person. Were either workflow to park on the review's escalation gate instead, 12h
  // would become a guillotine: the timeout is wall-clock from `startedAt`.
  it.each([
    ['floor', floor],
    ['worker', worker],
  ])('gives the %s workflow 12h so a slow scan can dispatch reviews', (_name, workflow) => {
    expect(workflow.settings?.timeout).toBe('12h');
  });

  // The invariant the 12h budget rests on, asserted directly rather than inferred from
  // the fan-out's step type. A `workflow.execute` to the review is the one way to
  // reintroduce the park, and it would regress silently: the YAML stays valid and
  // every other assertion here still passes.
  it('never waits synchronously on a review', () => {
    expect(
      workerSteps.filter(
        (step) =>
          step.type === 'workflow.execute' &&
          step.with?.['workflow-id'] === ALERTZERO_ATTACK_DISCOVERY_REVIEW_WORKFLOW_ID
      )
    ).toEqual([]);
  });

  // Systemic guard, not a point fix. Three separate references to the batched
  // child's output went stale during this re-site (`title` / `alert_ids` /
  // `summary_markdown`, then `alerts_context_count` and `status`), each failing
  // silently: an unknown field renders empty rather than erroring, so nothing
  // downstream notices. Enumerating what the child actually emits and checking
  // every reference against it catches the whole class.
  describe('runner references to the batched generation child', () => {
    const childYaml = ALERTZERO_ATTACK_DISCOVERY_BATCHED_GENERATION_WORKFLOW.yaml;
    const child = parse(childYaml) as YamlWorkflow;
    const runnerYaml = ALERTZERO_ATTACK_DISCOVERY_WORKER_WORKFLOW.yaml;

    const emitted = Object.keys(
      (child.steps ?? []).find(({ name }) => name === 'emit_result')?.with ?? {}
    );

    it('the child emits a non-empty output contract', () => {
      expect(emitted.length).toBeGreaterThan(0);
    });

    const referenced = [
      ...new Set(
        Array.from(
          runnerYaml.matchAll(/steps\.run_generation\.output\.([a-zA-Z_][a-zA-Z0-9_]*)/g),
          (match) => match[1]
        )
      ),
    ];

    it('references at least one field of the child output', () => {
      expect(referenced.length).toBeGreaterThan(0);
    });

    it('every steps.run_generation.output.<field> reference is a field the child emits', () => {
      expect(referenced.filter((field) => !emitted.includes(field))).toEqual([]);
    });
  });

  // The Attack Discovery Worker reports its domain outcomes through the AlertZero
  // plugin's `alertzero.reportWorkerOutcome` step. The step's input schema is the real
  // contract, and the plugin's own test validates every `with` block below against it.
  // This package cannot import solution code, so the step id and each event's
  // allowed keys are duplicated here rather than imported; if the step schema changes,
  // the plugin's contract test fails first and these follow.
  describe('Worker outcome telemetry', () => {
    const REPORT_STEP_TYPE = 'alertzero.reportWorkerOutcome';

    const REPORT_EVENT_KEYS: Record<string, readonly string[]> = {
      ad_worker_analysis_completed: ['analysis_error', 'event', 'verdict'],
      ad_worker_handoff_resolved: ['auto_approve_requested', 'event', 'outcome', 'verdict'],
      worker_investigation_closed: ['close_reason', 'event', 'investigation_id'],
      ad_worker_review_started: ['event', 'investigation_id', 'is_rereview'],
      ad_worker_run_completed: [
        'alerts_analyzed',
        'attacks_generated',
        'attacks_persisted',
        'batches_failed',
        'batches_total',
        'event',
        'run_outcome',
      ],
      worker_run_completed: [
        'candidates_found',
        'degraded_reason',
        'event',
        'items_dispatched',
        'items_failed',
        'items_in_flight',
        'lookup_failed',
        'run_outcome',
        'source_read_failed',
      ],
    };

    const fpTpAnalysis = parse(
      ALERTZERO_ATTACK_DISCOVERY_FP_TP_ANALYSIS_WORKFLOW.yaml
    ) as YamlWorkflow;
    const batchedGeneration = parse(
      ALERTZERO_ATTACK_DISCOVERY_BATCHED_GENERATION_WORKFLOW.yaml
    ) as YamlWorkflow;

    // Configured like the engine's templating engine: with `strictVariables` off, a
    // missing value renders as `''` rather than throwing.
    const runtimeLiquid = createWorkflowLiquidEngine({
      strictFilters: true,
      strictVariables: false,
    });

    // Renders one `with` value the way the engine does: a whole-value `${{ }}` keeps
    // its type, and anything else renders as a string template.
    const renderValue = (value: unknown, context: Record<string, unknown>): unknown => {
      if (typeof value === 'string' && value.startsWith('${{') && value.endsWith('}}')) {
        return runtimeLiquid.evalValueSync(value.slice(3, -2).trim(), context);
      }
      return typeof value === 'string' ? runtimeLiquid.parseAndRenderSync(value, context) : value;
    };

    const reportSteps = (steps: YamlStep[]) =>
      steps.filter((step) => step.type === REPORT_STEP_TYPE);

    const topLevelNames = (workflow: YamlWorkflow) => workflow.steps.map((step) => step.name);

    const allReportSteps = [...reportSteps(workerSteps), ...reportSteps(reviewSteps)];

    const renderField = (
      steps: YamlStep[],
      stepName: string,
      field: string,
      context: Record<string, unknown>
    ): unknown => renderValue(stepIn(steps, stepName)?.with?.[field], context);

    it('reports run_completed from the runner, in its own vocabulary and the shared one', () => {
      expect(reportSteps(workerSteps).map((step) => step.with?.event)).toEqual([
        'ad_worker_run_completed',
        'worker_run_completed',
      ]);
    });

    it('reports review_started, analysis_completed, handoff_resolved and both Investigation closes from the review', () => {
      expect(reportSteps(reviewSteps).map((step) => [step.name, step.with?.event])).toEqual([
        ['report_review_started', 'ad_worker_review_started'],
        ['report_analysis_completed', 'ad_worker_analysis_completed'],
        ['report_investigation_closed_false_positive', 'worker_investigation_closed'],
        ['report_handoff_resolved', 'ad_worker_handoff_resolved'],
        ['report_investigation_closed_declined', 'worker_investigation_closed'],
      ]);
    });

    it.each([
      ['Watch Floor worker', floorSteps],
      ['batched generation', flatten(batchedGeneration.steps)],
      ['FP/TP analysis', flatten(fpTpAnalysis.steps)],
      ['journal note', journalNoteSteps],
      ['forensics handoff', forensicsSteps],
    ])('adds no report step to the %s', (_name, steps) => {
      expect(reportSteps(steps)).toEqual([]);
    });

    it.each(allReportSteps.map((step) => [step.name, step] as const))(
      '%s sends only the keys its event allows',
      (_name, step) => {
        const allowed = REPORT_EVENT_KEYS[String(step.with?.event)] ?? [];

        expect(Object.keys(step.with ?? {}).filter((key) => !allowed.includes(key))).toEqual([]);
      }
    );

    // A report is telemetry. It must never fail, delay or cancel the Worker run.
    it.each(allReportSteps.map((step) => [step.name, step] as const))(
      '%s continues on failure',
      (_name, step) => {
        expect(step['on-failure']?.continue).toBe(true);
      }
    );

    // The step gives up after 20s on its own, so a YAML timeout would only repeat that bound.
    it.each(allReportSteps.map((step) => [step.name, step] as const))(
      '%s sets no timeout of its own',
      (_name, step) => {
        expect(step.timeout).toBeUndefined();
      }
    );

    // A step with `on-failure` cannot sit inside a `parallel` branch
    // (graph build rejects it), and nothing here may run inside a gate. Top-level
    // placement rules out both, and also any `switch` arm or `foreach` body. The one
    // exception is the false-positive close report, which has to follow its close
    // inside the verdict switch's `false_positive` arm (see `investigation_closed`).
    it.each(
      allReportSteps
        .filter((step) => step.name !== 'report_investigation_closed_false_positive')
        .map((step) => [step.name] as const)
    )('%s is a top-level step', (name) => {
      expect([...topLevelNames(worker), ...topLevelNames(review)]).toContain(name);
    });

    // A switch arm is a real subgraph, so unlike a `parallel` branch it accepts a
    // step-level `on-failure`. Building the graph is what proves it.
    it('builds the review execution graph with the report steps in place', () => {
      // The raw parse, not `WorkflowSchema.parse`: the schema strips `on-failure` from
      // every nested step (see `YamlStep` above), which would make the switch-arm check
      // vacuous.
      const graph = convertToWorkflowGraph(
        parse(ALERTZERO_ATTACK_DISCOVERY_REVIEW_WORKFLOW.yaml) as WorkflowYaml
      );

      expect(
        reportSteps(reviewSteps).map(({ name }) => graph.hasNode(`enterContinue_${name}`))
      ).toEqual([true, true, true, true, true]);
    });

    it('records a failed gate and lets the review continue', () => {
      expect(stepIn(reviewSteps, 'escalation_gate')?.['on-failure']).toEqual({ continue: true });
      const marker = stepIn(reviewSteps, 'record_gate_failed');
      expect(marker?.type).toBe('ai.conversation.metadata.patch');
      expect(marker?.if).toBe(
        '${{ steps.resolve_escalation.output.escalate == true and steps.escalation_gate.error != blank }}'
      );
      expect(JSON.stringify(marker?.with)).toContain('GATE FAILED');
    });

    describe('run_completed', () => {
      const names = topLevelNames(worker);
      const report = stepIn(workerSteps, 'report_run_completed');

      it('is the runner report step', () => {
        expect(report?.type).toBe(REPORT_STEP_TYPE);
      });

      it('reports after every review batch has dispatched', () => {
        expect(names.indexOf('report_run_completed')).toBeGreaterThan(
          names.indexOf('run_review_batches')
        );
      });

      // `workflow.output` ends the run, so a report after either output would never execute.
      it('reports immediately before the shared run report and the run outputs', () => {
        expect(names.slice(names.indexOf('report_run_completed'))).toEqual([
          'report_run_completed',
          'report_worker_run_completed',
          'emit_failed_result',
          'emit_result',
        ]);
      });

      it('keeps the existing runner steps in their order', () => {
        expect(
          names.filter(
            (name) => name !== 'report_run_completed' && name !== 'report_worker_run_completed'
          )
        ).toEqual([
          'run_generation',
          'resolve_fanout',
          'log_empty_run',
          'match_fingerprints',
          'resolve_dispatch',
          'run_review_batches',
          'run_unmatched_reviews',
          'run_attach_batches',
          'resolve_run_verdict',
          'emit_failed_result',
          'emit_result',
        ]);
      });

      it.each([
        ['alerts_analyzed', 'steps.run_generation.output.alerts_analyzed'],
        ['batches_total', 'steps.run_generation.output.batches_total'],
        ['batches_failed', 'steps.run_generation.output.batches_failed'],
        ['attacks_generated', 'steps.run_generation.output.discoveries_generated'],
        ['attacks_persisted', 'steps.resolve_fanout.output.attack_count'],
      ])('sources %s from %s', (field, source) => {
        expect(report?.with?.[field]).toBe(`\${{ ${source} | default: 0 }}`);
      });

      it.each(['alerts_analyzed', 'batches_total', 'batches_failed', 'attacks_generated'])(
        'reports %s as a number',
        (field) => {
          expect(
            renderField(workerSteps, 'report_run_completed', field, {
              steps: {
                run_generation: {
                  output: {
                    alerts_analyzed: 250,
                    batches_failed: 1,
                    batches_total: 3,
                    discoveries_generated: 7,
                  },
                },
              },
            })
          ).toEqual(expect.any(Number));
        }
      );

      it.each(['alerts_analyzed', 'batches_total', 'batches_failed', 'attacks_generated'])(
        'reports %s as 0 when the generation output lacks it',
        (field) => {
          expect(
            renderField(workerSteps, 'report_run_completed', field, {
              steps: { run_generation: { output: {} } },
            })
          ).toBe(0);
        }
      );

      describe('run_outcome', () => {
        interface RunScenario {
          batchesFailed: number;
          batchesTotal: number;
          generated: number;
          persisted: number;
        }

        const renderRunOutcome = ({
          batchesFailed,
          batchesTotal,
          generated,
          persisted,
        }: RunScenario): unknown =>
          renderField(workerSteps, 'report_run_completed', 'run_outcome', {
            steps: {
              resolve_fanout: { output: { attack_count: persisted } },
              run_generation: {
                output: {
                  batches_failed: batchesFailed,
                  batches_total: batchesTotal,
                  discoveries_generated: generated,
                },
              },
            },
          });

        it.each([
          [
            'produced',
            'attacks persisted with every batch delivered',
            { batchesFailed: 0, batchesTotal: 3, generated: 5, persisted: 4 },
          ],
          [
            'empty_no_alerts',
            'no alert to batch',
            { batchesFailed: 0, batchesTotal: 0, generated: 0, persisted: 0 },
          ],
          [
            'empty_no_attacks',
            'every batch delivered and the model found no attack',
            { batchesFailed: 0, batchesTotal: 2, generated: 0, persisted: 0 },
          ],
          [
            'empty_all_duplicates',
            'every generated attack already persisted by an earlier run',
            { batchesFailed: 0, batchesTotal: 2, generated: 3, persisted: 0 },
          ],
          [
            'degraded_partial',
            'attacks persisted while some batches failed',
            { batchesFailed: 1, batchesTotal: 3, generated: 2, persisted: 2 },
          ],
          [
            'degraded_partial',
            'no attack while some batches failed',
            { batchesFailed: 1, batchesTotal: 3, generated: 0, persisted: 0 },
          ],
          [
            'failed_all_batches',
            'every batch failed',
            { batchesFailed: 3, batchesTotal: 3, generated: 0, persisted: 0 },
          ],
        ] as const)('renders %s for %s', (expected, _scenario, scenario) => {
          expect(renderRunOutcome(scenario)).toBe(expected);
        });

        it('renders a closed value when the generation output is missing entirely', () => {
          expect(
            renderField(workerSteps, 'report_run_completed', 'run_outcome', {
              steps: { resolve_fanout: { output: {} }, run_generation: { output: {} } },
            })
          ).toBe('empty_no_alerts');
        });

        // `skipped_space_disabled` was in the RFC's vocabulary, but nothing in the
        // runner produces it: a disabled space never launches the run at all.
        it('never renders skipped_space_disabled', () => {
          expect(String(report?.with?.run_outcome)).not.toContain('skipped_space_disabled');
        });
      });
    });

    describe('worker_run_completed', () => {
      const report = stepIn(workerSteps, 'report_worker_run_completed');

      // The outcome and its reason come from the run verdict, the same decision that ends the
      // run failed or completed. The mapping itself is the verdict step's own unit test.
      it.each(['run_outcome', 'degraded_reason'])('takes %s from the run verdict', (field) => {
        expect(report?.with?.[field]).toBe(`{{ steps.resolve_run_verdict.output.${field} }}`);
      });

      it('reports after the verdict has been resolved', () => {
        const names = topLevelNames(worker);

        expect(names.indexOf('report_worker_run_completed')).toBeGreaterThan(
          names.indexOf('resolve_run_verdict')
        );
      });

      it.each([
        ['candidates_found', 3],
        ['items_dispatched', 3],
        ['items_failed', 1],
        ['items_in_flight', 0],
      ])('reports %s as the batch count %s', (field, expected) => {
        expect(
          renderField(workerSteps, 'report_worker_run_completed', field, {
            steps: { run_generation: { output: { batches_failed: 1, batches_total: 3 } } },
          })
        ).toBe(expected);
      });
    });

    describe('review_started', () => {
      const names = topLevelNames(review);
      const report = stepIn(reviewSteps, 'report_review_started');

      it('is a review report step', () => {
        expect(report?.type).toBe(REPORT_STEP_TYPE);
      });

      // `verify_investigation` has no `on-failure`, so reaching the report means the
      // Investigation exists and its id joins Investigation events to the run.
      it('reports immediately after the Investigation is verified', () => {
        expect(names.indexOf('report_review_started') - names.indexOf('verify_investigation')).toBe(
          1
        );
      });

      it('reports the derived Investigation id', () => {
        expect(report?.with?.investigation_id).toBe(derivedInvestigationId);
      });

      // The create 409s on a re-review and continues, so its error is the signal.
      it.each([
        [true, 'the create conflicted with an existing Investigation', { error: { type: 'x' } }],
        [false, 'the create opened the Investigation', { output: { conversation_id: 'x' } }],
      ])('reports is_rereview %s when %s', (expected, _scenario, openInvestigation) => {
        expect(
          renderField(reviewSteps, 'report_review_started', 'is_rereview', {
            steps: { open_investigation: openInvestigation },
          })
        ).toBe(expected);
      });
    });

    describe('analysis_completed', () => {
      const names = topLevelNames(review);
      const report = stepIn(reviewSteps, 'report_analysis_completed');

      it('is a review report step', () => {
        expect(report?.type).toBe(REPORT_STEP_TYPE);
      });

      it('reports immediately after the verdict is recorded', () => {
        expect(names.indexOf('report_analysis_completed') - names.indexOf('refresh_verdict')).toBe(
          1
        );
      });

      // `refresh_verdict` is conditional; the report must not inherit its guard.
      it('reports for every verdict', () => {
        expect(report?.if).toBeUndefined();
      });

      it('reports the resolved verdict', () => {
        expect(report?.with?.verdict).toBe('{{ steps.resolve_analysis.output.verdict }}');
      });

      it.each([
        [true, 'the analysis child failed', { error: { message: 'boom' } }],
        [false, 'the analysis child completed', { output: { verdict: 'true_positive' } }],
      ])('reports analysis_error %s when %s', (expected, _scenario, runAnalysis) => {
        expect(
          renderField(reviewSteps, 'report_analysis_completed', 'analysis_error', {
            steps: { run_fp_tp_analysis: runAnalysis },
          })
        ).toBe(expected);
      });
    });

    describe('handoff_resolved', () => {
      const names = topLevelNames(review);
      const report = stepIn(reviewSteps, 'report_handoff_resolved');

      it('is a review report step', () => {
        expect(report?.type).toBe(REPORT_STEP_TYPE);
      });

      it('reports immediately after the decision is recorded', () => {
        expect(names.indexOf('report_handoff_resolved') - names.indexOf('record_decision')).toBe(1);
      });

      // `record_decision` is an unconditional `data.set`, so without this guard every
      // non-escalated review would report a handoff that never happened. A failed
      // gate has no decision to report.
      it('reports only for an escalated review whose gate finished', () => {
        expect(report?.if).toBe(
          '${{ steps.resolve_escalation.output.escalate == true and steps.escalation_gate.error == blank }}'
        );
      });

      it('reports the verdict that escalated', () => {
        expect(report?.with?.verdict).toBe('{{ steps.resolve_analysis.output.verdict }}');
      });

      it('reports whether the review asked the gate to auto-approve', () => {
        expect(
          renderField(reviewSteps, 'report_handoff_resolved', 'auto_approve_requested', {
            steps: { resolve_escalation: { output: { auto_approve: true } } },
          })
        ).toBe(true);
      });

      it.each([
        [
          'approved',
          'an approved handoff whose action succeeded',
          { approved: true, declined: false, expired: false },
          { decision: 'approved', status: 'succeeded' },
        ],
        [
          'dismissed',
          'a dismissed handoff',
          { approved: false, declined: true, expired: false },
          { decision: 'dismissed', status: 'no_action' },
        ],
        [
          'expired',
          'a proposal nobody decided',
          { approved: false, declined: false, expired: true },
          { status: 'expired' },
        ],
        [
          'aborted',
          'a proposal whose gate stopped before the deadline',
          { approved: false, declined: false, expired: true },
          { status: 'aborted' },
        ],
        [
          'approved_action_failed',
          'an approved handoff whose action failed',
          { approved: false, declined: false, expired: false },
          { decision: 'approved', status: 'failed' },
        ],
      ])('renders outcome %s for %s', (expected, _scenario, recordDecision, gate) => {
        expect(
          renderField(reviewSteps, 'report_handoff_resolved', 'outcome', {
            steps: {
              escalation_gate: { output: gate },
              record_decision: { output: recordDecision },
            },
          })
        ).toBe(expected);
      });
    });

    // The Worker reports its own Investigation closes, one report right after each of
    // the review's two close sites. Each close continues on failure, so the report is
    // guarded on the close having succeeded; otherwise a failed close would still
    // count as closed.
    describe('investigation_closed', () => {
      const falsePositiveArm =
        (stepIn(reviewSteps, 'apply_verdict')?.cases ?? []).find(
          ({ match }) => match === 'false_positive'
        )?.steps ?? [];
      const armNames = falsePositiveArm.map(({ name }) => name);
      const names = topLevelNames(review);
      const falsePositiveReport = stepIn(reviewSteps, 'report_investigation_closed_false_positive');
      const declinedReport = stepIn(reviewSteps, 'report_investigation_closed_declined');

      const closeReasonOf = (name: string) =>
        (stepIn(reviewSteps, name)?.with?.updates as { close_reason?: string })?.close_reason;

      const renderIf = (step: YamlStep | undefined, context: Record<string, unknown>) =>
        renderValue(step?.if, context);

      it.each([
        ['report_investigation_closed_false_positive', falsePositiveReport],
        ['report_investigation_closed_declined', declinedReport],
      ])('%s is a review report step', (_name, report) => {
        expect(report?.type).toBe(REPORT_STEP_TYPE);
      });

      it.each([
        ['report_investigation_closed_false_positive', falsePositiveReport],
        ['report_investigation_closed_declined', declinedReport],
      ])('%s reports the derived Investigation id', (_name, report) => {
        expect(report?.with?.investigation_id).toBe(derivedInvestigationId);
      });

      // The reported reason is the literal the close writes, so the two cannot drift.
      it.each([
        ['report_investigation_closed_false_positive', 'close_investigation_false_positive'],
        ['report_investigation_closed_declined', 'close_investigation_declined'],
      ])('%s reports the close reason %s writes', (name, close) => {
        expect(stepIn(reviewSteps, name)?.with?.close_reason).toBe(closeReasonOf(close));
      });

      it.each([
        ['report_investigation_closed_false_positive', 'false_positive'],
        ['report_investigation_closed_declined', 'other'],
      ])('%s reports close_reason %s', (name, reason) => {
        expect(stepIn(reviewSteps, name)?.with?.close_reason).toBe(reason);
      });

      describe('after a false-positive close', () => {
        // Inside the arm, before the attack close: that close fails the run when it
        // fails, so a report after the switch would miss an Investigation that was
        // already closed.
        it('reports immediately after close_investigation_false_positive in its arm', () => {
          expect(
            armNames.indexOf('report_investigation_closed_false_positive') -
              armNames.indexOf('close_investigation_false_positive')
          ).toBe(1);
        });

        it('keeps the close as the first step of the arm', () => {
          expect(armNames[0]).toBe('close_investigation_false_positive');
        });

        it('keeps the existing arm steps in their order', () => {
          expect(
            armNames.filter((name) => name !== 'report_investigation_closed_false_positive')
          ).toEqual([
            'close_investigation_false_positive',
            'close_attack_false_positive',
            'journal_fp_closed',
            'journal_attack_status_false_positive',
          ]);
        });

        // The acknowledge and tag counts are the shared journal after the switch.
        // This note only records the lifecycle: the alerts were not closed.
        it('does not claim the detection alerts were left open', () => {
          const message = asInputs(stepIn(reviewSteps, 'journal_fp_closed')).message;

          expect(message).toContain('Detection alerts are not closed.');
          expect(message).not.toContain('left open');
        });

        // A human can close the Investigation while the analysis runs. The patch then
        // succeeds without changing `status`, and that close is already reported by
        // Agentic Investigations, so reporting it here would count it twice.
        it('reports only when the close succeeded and changed the status', () => {
          expect(falsePositiveReport?.if).toBe(
            "${{ steps.close_investigation_false_positive.error == blank and steps.close_investigation_false_positive.output.changed_fields contains 'status' }}"
          );
        });

        it.each([
          [
            true,
            'the close changed the status',
            { output: { changed_fields: ['status', 'close_reason', 'verdict'] } },
          ],
          [
            false,
            'the Investigation was already closed',
            { output: { changed_fields: ['close_reason', 'verdict'] } },
          ],
          [false, 'the close was a no-op', { output: { changed_fields: [] } }],
          [false, 'the close failed and continued', { error: { message: 'boom' } }],
        ])('renders the guard %s when %s', (expected, _scenario, close) => {
          expect(
            renderIf(falsePositiveReport, {
              steps: { close_investigation_false_positive: close },
            })
          ).toBe(expected);
        });
      });

      describe('after a declined escalation', () => {
        it('reports immediately after close_investigation_declined', () => {
          expect(
            names.indexOf('report_investigation_closed_declined') -
              names.indexOf('close_investigation_declined')
          ).toBe(1);
        });

        // A human close through Agentic Investigations dismisses the pending gate, which
        // resumes this review as a decline. Its close then finds the Investigation
        // already closed and changes no `status`, so it must not report a second close.
        it('reports only for a declined escalation whose close succeeded and changed the status', () => {
          expect(declinedReport?.if).toBe(
            "${{ steps.record_decision.output.declined == true and steps.close_investigation_declined.error == blank and steps.close_investigation_declined.output.changed_fields contains 'status' }}"
          );
        });

        it.each([
          [
            true,
            'a decline whose close changed the status',
            true,
            { output: { changed_fields: ['status', 'close_reason', 'verdict'] } },
          ],
          [
            false,
            'a decline after a human already closed the Investigation',
            true,
            { output: { changed_fields: ['close_reason', 'verdict'] } },
          ],
          [false, 'a decline whose close failed', true, { error: { message: 'boom' } }],
          [false, 'no decline, so no close ran', false, undefined],
        ])('renders the guard %s for %s', (expected, _scenario, declined, close) => {
          expect(
            renderIf(declinedReport, {
              steps: {
                ...(close ? { close_investigation_declined: close } : {}),
                record_decision: { output: { declined } },
              },
            })
          ).toBe(expected);
        });
      });
    });

    describe('reports added without reordering the review', () => {
      it('keeps the existing review steps in their order', () => {
        const withoutReports = topLevelNames(review).filter(
          (name) =>
            ![
              'report_review_started',
              'report_analysis_completed',
              'report_handoff_resolved',
              'report_investigation_closed_declined',
            ].includes(name)
        );

        expect(withoutReports).toEqual([
          'resolve_investigation_id',
          'resolve_display_text',
          'open_investigation',
          'verify_investigation',
          'append_workflow_execution',
          'journal_review_started',
          'journal_related_investigation',
          'attach_discovery',
          'attach_alerts',
          'verify_evidence',
          'journal_evidence_attached',
          'collect_impact_entities',
          'attach_impact',
          'journal_impact_recorded',
          'journal_analysis_started',
          'run_fp_tp_analysis',
          'resolve_analysis',
          'attach_verdict',
          'refresh_verdict',
          'journal_analysis_finished',
          'resolve_context',
          'apply_verdict',
          'resolve_escalation',
          'read_fingerprint_alerts',
          'resolve_chain_alert_ids',
          'resolve_retire_alert_ids',
          'resolve_alert_retirement',
          'tag_correlated_alerts',
          'acknowledge_correlated_alerts',
          'verify_alerts_retired',
          'resolve_alerts_retired',
          'journal_alerts_retired',
          'escalation_gate',
          'record_gate_failed',
          'read_proposal_decision',
          'record_decision',
          'journal_decision_recorded',
          'record_forensics_handoff',
          'close_investigation_declined',
          'read_fingerprint_alerts_after_gate',
          'resolve_gate_chain_alert_ids',
          'resolve_gate_alert_ids',
          'tag_dismissed_false_positive',
          'tag_dismissed_other',
          'acknowledge_dismissed',
          'tag_approved_handoff',
          'acknowledge_approved_handoff',
          'close_attack_declined',
          'journal_attack_status_declined',
          'record_decision_lapsed',
          'emit_result',
        ]);
      });
    });

    describe('fingerprint matching failure', () => {
      it('continues when fingerprint matching fails', () => {
        expect(stepIn(workerSteps, 'match_fingerprints')?.['on-failure']?.continue).toBe(true);
      });

      it('reviews the generated attacks when fingerprint matching fails', () => {
        const fallback = stepIn(workerSteps, 'run_unmatched_reviews');

        expect(fallback?.if).toBe('${{ steps.match_fingerprints.error != blank }}');
        expect(fallback?.foreach).toBe('${{ steps.resolve_fanout.output.batches }}');
        expect(stepIn(workerSteps, 'run_unmatched_review')?.with?.['workflow-id']).toBe(
          ALERTZERO_ATTACK_DISCOVERY_REVIEW_WORKFLOW_ID
        );
      });
    });

    describe('attach', () => {
      const attach = parse(ALERTZERO_ATTACK_DISCOVERY_ATTACH_WORKFLOW.yaml) as YamlWorkflow;
      const attachSteps = flatten(attach.steps);

      it('is installed with the Attack Discovery workflows', () => {
        expect(ALERTZERO_ATTACK_DISCOVERY_WORKFLOW_IDS).toContain(
          ALERTZERO_ATTACK_DISCOVERY_ATTACH_WORKFLOW_ID
        );
      });

      it('launches from the runner for each matched attack', () => {
        expect(stepIn(workerSteps, 'run_attach')?.with?.['workflow-id']).toBe(
          ALERTZERO_ATTACK_DISCOVERY_ATTACH_WORKFLOW_ID
        );
      });

      it('passes the matched investigation id through, so a continuation does not open its own', () => {
        expect(asInputs(stepIn(workerSteps, 'run_attach')).investigation_id).toBe(
          '{{ foreach.item.investigation_id }}'
        );
      });

      it('passes the continuation alert ids through as a typed array', () => {
        expect(asInputs(stepIn(workerSteps, 'run_attach')).alert_ids).toBe(
          '${{ foreach.item.alert_ids }}'
        );
      });

      it('waits for the review to create the investigation', () => {
        expect(stepIn(attachSteps, 'wait_for_investigation')?.type).toBe(
          'ai.conversation.metadata.read'
        );
        expect(stepIn(attachSteps, 'wait_for_investigation')?.with?.conversation_id).toBe(
          '{{ inputs.investigation_id }}'
        );
      });

      it('retries that read for the 15 minutes a missing investigation stays in flight', () => {
        expect(stepIn(attachSteps, 'wait_for_investigation')?.['on-failure']).toEqual({
          retry: { 'max-attempts': 30, delay: '30s' },
          continue: true,
        });
      });

      it('reviews the attack when the investigation never appears', () => {
        const fallbackReview = stepIn(attachSteps, 'review_when_investigation_missing');

        expect(fallbackReview?.type).toBe('workflow.executeAsync');
        expect(fallbackReview?.if).toBe('${{ steps.wait_for_investigation.error != blank }}');
        expect(fallbackReview?.with?.['workflow-id']).toBe(
          ALERTZERO_ATTACK_DISCOVERY_REVIEW_WORKFLOW_ID
        );
        expect(asInputs(fallbackReview).related_investigation_id).toBe(
          '{{ inputs.investigation_id }}'
        );
        expect(asInputs(fallbackReview).related_link_reason).toBe('investigation_missing');
        expect(asInputs(fallbackReview).autonomy).toBe(
          "${{ inputs.autonomy | default: 'manual' }}"
        );
      });

      it('retargets the pending fingerprint before the fallback review starts', () => {
        const names = attach.steps?.map((step) => step.name) ?? [];

        expect(names.indexOf('retarget_pending_fingerprint')).toBeGreaterThan(
          names.indexOf('wait_for_investigation')
        );
        expect(names.indexOf('retarget_pending_fingerprint')).toBeLessThan(
          names.indexOf('review_when_investigation_missing')
        );
        expect(stepIn(attachSteps, 'retarget_pending_fingerprint')?.type).toBe(
          'elasticsearch.update'
        );
        expect(stepIn(attachSteps, 'retarget_pending_fingerprint')?.if).toContain(
          'inputs.retarget_if_missing != false'
        );
        expect(stepIn(attachSteps, 'retarget_pending_fingerprint')?.if).toContain(
          'steps.wait_for_investigation.error != blank'
        );
        const script = stepIn(attachSteps, 'retarget_pending_fingerprint')?.with?.script as {
          source?: string;
          params?: {
            expected?: { investigation_id?: string };
            next?: { expires_at?: string; last_alert_at?: string };
            alerts?: { values?: string };
          };
        };
        expect(script.source).toContain("ctx.op = 'noop'");
        expect(script.source).toContain('params.expected.investigation_id');
        expect(script.source).toContain('params.alerts.values');
        expect(script.params?.expected?.investigation_id).toBe('{{ inputs.investigation_id }}');
        expect(script.params?.next?.expires_at).toBe('{{ inputs.expires_at }}');
        expect(script.params?.next?.last_alert_at).toBe('{{ inputs.last_alert_at }}');
        expect(script.params?.alerts?.values).toBe(
          '${{ inputs.alert_ids | default: consts.no_alert_ids }}'
        );
      });

      it('leaves a fingerprint younger than 15 minutes to its review', () => {
        const script = stepIn(attachSteps, 'retarget_pending_fingerprint')?.with?.script as {
          source?: string;
          params?: { expected?: { pending_ms?: number } };
        };

        expect(script.source).toContain('params.expected.pending_ms');
        expect(script.source).toContain("ctx._source['@timestamp']");
        expect(script.params?.expected?.pending_ms).toBe(15 * 60 * 1000);
      });

      it('writes this attack its own fingerprint when the retarget loses the document', () => {
        const names = attach.steps?.map((step) => step.name) ?? [];
        const write = stepIn(attachSteps, 'write_own_fingerprint_when_retarget_lost');
        const expression = String(write?.if)
          .replace(/^\$\{\{\s*/, '')
          .replace(/\s*\}\}$/, '');
        const engine = createWorkflowLiquidEngine();
        const context = (steps: Record<string, unknown>, retargetIfMissing = true) => ({
          inputs: {
            fingerprint_pending: true,
            retarget_if_missing: retargetIfMissing,
            own_fingerprint_id: 'fp-b',
            investigation_id: 'investigation-a',
          },
          steps: {
            wait_for_investigation: { error: 'not found' },
            resolve_own_investigation_id: { output: { investigation_id: 'investigation-b' } },
            ...steps,
          },
        });
        const found = {
          find_pending_fingerprint: { output: { hits: { hits: [{ _id: 'fp-shared' }] } } },
        };

        expect(names.indexOf('write_own_fingerprint_when_retarget_lost')).toBeGreaterThan(
          names.indexOf('retarget_pending_fingerprint')
        );
        expect(names.indexOf('write_own_fingerprint_when_retarget_lost')).toBeLessThan(
          names.indexOf('review_when_investigation_missing')
        );
        expect(write?.type).toBe('elasticsearch.index');
        expect(write?.with?.op_type).toBe('create');
        expect(write?.with?.id).toBe('{{ inputs.own_fingerprint_id }}');
        expect(stepIn(attachSteps, 'retarget_pending_fingerprint')?.with?._source).toBe(true);
        expect(write?.if).toContain("steps.retarget_pending_fingerprint.output.result == 'noop'");
        expect(write?.if).toContain(
          'steps.retarget_pending_fingerprint.output.get._source.attributes.investigation_id != inputs.investigation_id'
        );
        expect(write?.if).toContain(
          'steps.retarget_pending_fingerprint.output.get._source.attributes.investigation_id != steps.resolve_own_investigation_id.output.investigation_id'
        );
        expect(write?.if).toContain(
          'steps.find_pending_fingerprint.output.hits.hits[0]._id == blank'
        );
        expect(
          engine.evalValueSync(
            expression,
            context({
              ...found,
              retarget_pending_fingerprint: {
                output: {
                  result: 'noop',
                  get: {
                    _source: { attributes: { investigation_id: 'investigation-winner' } },
                  },
                },
              },
            })
          )
        ).toBe(true);
        expect(
          engine.evalValueSync(
            expression,
            context({
              find_pending_fingerprint: { output: { hits: { hits: [] } } },
            })
          )
        ).toBe(true);
        expect(
          engine.evalValueSync(
            expression,
            context({
              ...found,
              retarget_pending_fingerprint: {
                output: {
                  result: 'noop',
                  get: { _source: { attributes: { investigation_id: 'investigation-a' } } },
                },
              },
            })
          )
        ).toBe(false);
        expect(
          engine.evalValueSync(
            expression,
            context({
              ...found,
              retarget_pending_fingerprint: {
                output: {
                  result: 'noop',
                  get: { _source: { attributes: { investigation_id: 'investigation-b' } } },
                },
              },
            })
          )
        ).toBe(false);
        expect(
          engine.evalValueSync(
            expression,
            context({
              ...found,
              retarget_pending_fingerprint: {
                output: { result: 'noop', get: { _source: {} } },
              },
            })
          )
        ).toBe(false);
        expect(
          engine.evalValueSync(
            expression,
            context({
              ...found,
              retarget_pending_fingerprint: { output: { result: 'updated' } },
            })
          )
        ).toBe(false);
        expect(
          engine.evalValueSync(
            expression,
            context(
              {
                find_pending_fingerprint: {
                  error: 'search failed',
                  output: { hits: { hits: [] } },
                },
              },
              true
            )
          )
        ).toBe(false);
        expect(
          engine.evalValueSync(
            expression,
            context({ find_pending_fingerprint: { output: { hits: { hits: [] } } } }, false)
          )
        ).toBe(false);
      });

      it('writes this attack its own fingerprint when a failed read never clears', () => {
        const names = attach.steps?.map((step) => step.name) ?? [];
        const write = stepIn(attachSteps, 'write_own_fingerprint_when_unreadable');

        expect(names.indexOf('write_own_fingerprint_when_unreadable')).toBeGreaterThan(
          names.indexOf('retarget_pending_fingerprint')
        );
        expect(names.indexOf('write_own_fingerprint_when_unreadable')).toBeLessThan(
          names.indexOf('review_when_investigation_missing')
        );
        expect(write?.type).toBe('elasticsearch.index');
        expect(write?.with?.op_type).toBe('create');
        expect(write?.if).toContain('inputs.retarget_if_missing == false');
        expect(write?.if).toContain('inputs.fingerprint_pending == true');
        expect(write?.if).toContain('steps.wait_for_investigation.error != blank');
        expect(write?.with?.document).toEqual(
          expect.objectContaining({
            attributes: expect.objectContaining({
              investigation_id: '{{ steps.resolve_own_investigation_id.output.investigation_id }}',
              attack_discovery_id: '{{ inputs.attack_discovery_id }}',
            }),
          })
        );
      });

      it('adds the continuation alert ids only after the investigation appears', () => {
        const extend = stepIn(attachSteps, 'extend_pending_fingerprint');
        const script = extend?.with?.script as { source?: string } | undefined;

        expect(extend?.type).toBe('elasticsearch.update');
        expect(extend?.if).toContain('steps.wait_for_investigation.error == blank');
        expect(extend?.if).toContain('inputs.fingerprint_pending == true');
        expect(extend?.if).toContain("steps.resolve_attach_row.output.row != 'review'");
        expect(script?.source).toContain('params.alert_ids.values');
      });

      it('re-reads the investigation before attaching and reviews it when that read has changed', () => {
        const names = attach.steps?.map((step) => step.name) ?? [];

        expect(names.indexOf('reread_investigation')).toBeGreaterThan(
          names.indexOf('wait_for_investigation')
        );
        expect(names.indexOf('reread_investigation')).toBeLessThan(
          names.indexOf('journal_attach_started')
        );
        expect(stepIn(attachSteps, 'write_own_fingerprint')?.with?.op_type).toBe('create');
        expect(
          asInputs(stepIn(attachSteps, 'review_when_investigation_changed')).related_link_reason
        ).toBe('{{ steps.resolve_attach_row.output.reason }}');
        expect(asInputs(stepIn(workerSteps, 'run_attach')).own_fingerprint_id).toBe(
          '{{ foreach.item.own_fingerprint_id }}'
        );
        expect(asInputs(stepIn(workerSteps, 'run_attach')).expires_at).toBe(
          '{{ foreach.item.expires_at }}'
        );
      });

      it('does not create the investigation', () => {
        expect(attachSteps.some((step) => step.type === 'ai.conversation.create')).toBe(false);
      });

      it('attaches the attack discovery to the matched investigation', () => {
        expect(stepIn(attachSteps, 'attach_discovery')?.with).toEqual(
          expect.objectContaining({
            conversation_id: '{{ inputs.investigation_id }}',
            origin: '{{ inputs.attack_discovery_id }}',
            type: 'security.attack_discovery',
          })
        );
      });

      it('attaches the continuation alerts in batches on that same investigation', () => {
        expect(stepIn(attachSteps, 'attach_alerts')?.foreach).toBe(
          '{{ inputs.alert_ids | default: consts.no_alert_ids | chunk: consts.alerts_per_attachment }}'
        );
      });

      it('stores each alert batch as a security.alerts attachment', () => {
        expect(stepIn(attachSteps, 'attach_alert_batch')?.with).toEqual(
          expect.objectContaining({
            conversation_id: '{{ inputs.investigation_id }}',
            type: 'security.alerts',
            data: { alertIds: '${{ foreach.item }}' },
          })
        );
      });

      it('journals the match, then the attachment attempt, then alert tagging', () => {
        expect(attach.steps?.map((step) => step.name)).toEqual([
          'wait_for_investigation',
          'resolve_own_investigation_id',
          'find_pending_fingerprint',
          'retarget_pending_fingerprint',
          'write_own_fingerprint_when_unreadable',
          'write_own_fingerprint_when_retarget_lost',
          'review_when_investigation_missing',
          'reread_investigation',
          'resolve_attach_row',
          'write_own_fingerprint',
          'review_when_investigation_changed',
          'extend_pending_fingerprint',
          'journal_attach_started',
          'attach_discovery',
          'attach_alerts',
          'journal_evidence_attached',
          'collect_impact_entities',
          'attach_impact',
          'journal_impact_recorded',
          'resolve_alert_tag',
          'tag_correlated_alerts',
          'acknowledge_correlated_alerts',
          'verify_alerts_retired',
          'resolve_alerts_retired',
          'journal_alerts_retired',
        ]);
      });

      it('journals the match before any attachment write', () => {
        const names = attach.steps?.map((step) => step.name) ?? [];
        expect(names.indexOf('journal_attach_started')).toBeLessThan(
          names.indexOf('attach_discovery')
        );
      });

      it('says why FP/TP was skipped', () => {
        expect(asInputs(stepIn(attachSteps, 'journal_attach_started')).message).toContain(
          'FP/TP analysis was skipped because this attack matches one already under investigation.'
        );
      });

      it('says a closed false positive is already closed', async () => {
        const rendered = await createWorkflowLiquidEngine().parseAndRender(
          asInputs(stepIn(attachSteps, 'journal_attach_started')).message,
          {
            inputs: {
              attack_discovery_id: 'attack-1',
              title: 'Lateral movement',
              alert_ids: ['a1', 'a2'],
              tag_fp_chain_alerts: true,
              parent_run_id: 'run-1',
            },
            execution: { id: 'attach-exec-1' },
            consts: attach.consts,
          }
        );

        expect(rendered).toContain(
          'FP/TP analysis was skipped because this Investigation is already closed as a false positive.'
        );
        expect(rendered).not.toContain('already under investigation');
        expect(rendered).not.toContain('correlated detection alert');
      });

      it('does not claim the attachments landed in the opening note', () => {
        expect(asInputs(stepIn(attachSteps, 'journal_attach_started')).message).not.toContain(
          'Attempted attachment'
        );
      });

      it('journals the attachment attempt after the alert batches', () => {
        const names = attach.steps?.map((step) => step.name) ?? [];
        expect(names.indexOf('journal_evidence_attached')).toBeGreaterThan(
          names.indexOf('attach_alerts')
        );
      });

      it('points at the attachment list instead of claiming every batch landed', () => {
        expect(asInputs(stepIn(attachSteps, 'journal_evidence_attached')).message).toContain(
          'See the attachment list for what landed.'
        );
      });

      it('journals alert retirement when the re-read says the handoff is approved', () => {
        expect(stepIn(attachSteps, 'journal_alerts_retired')?.if).toBe(
          "${{ steps.wait_for_investigation.error == blank and steps.resolve_attach_row.output.row == 'handed_off' and inputs.alert_ids != blank }}"
        );
        expect(stepIn(attachSteps, 'verify_alerts_retired')?.if).toBe(
          stepIn(attachSteps, 'journal_alerts_retired')?.if
        );
      });

      it('journals the read-back counts, including zero', async () => {
        const rendered = await createWorkflowLiquidEngine().parseAndRender(
          asInputs(stepIn(attachSteps, 'journal_alerts_retired')).message,
          {
            execution: { id: 'attach-exec-1' },
            steps: {
              resolve_alert_tag: { output: { tag: 'az:ad_correlated' } },
              resolve_alerts_retired: {
                output: {
                  read: true,
                  requested: 3,
                  tagged: 0,
                  open: 3,
                  acknowledged: 0,
                  closed: 0,
                },
              },
            },
          }
        );

        expect(rendered).toContain('Tagged 0 of 3 detection alert(s) az:ad_correlated');
        expect(rendered).not.toContain('error');
      });

      it('passes the false-positive tag flag through as a typed boolean', () => {
        expect(asInputs(stepIn(workerSteps, 'run_attach')).tag_fp_chain_alerts).toBe(
          '${{ foreach.item.tag_fp_chain_alerts }}'
        );
      });

      it('does not pass an in-review tag flag', () => {
        expect(asInputs(stepIn(workerSteps, 'run_attach')).tag_in_review_alerts).toBeUndefined();
      });

      it('passes the worker autonomy through so a fallback review keeps it', () => {
        expect(asInputs(stepIn(workerSteps, 'run_attach')).autonomy).toBe('${{ inputs.autonomy }}');
      });

      it('passes the pending flag through as a typed boolean', () => {
        expect(asInputs(stepIn(workerSteps, 'run_attach')).fingerprint_pending).toBe(
          '${{ foreach.item.fingerprint_pending }}'
        );
      });

      it('passes the confirmed-missing flag through as a typed boolean', () => {
        expect(asInputs(stepIn(workerSteps, 'run_attach')).retarget_if_missing).toBe(
          '${{ foreach.item.retarget_if_missing }}'
        );
      });

      it('passes the retirement journal flag through as a typed boolean', () => {
        expect(asInputs(stepIn(workerSteps, 'run_attach')).journal_alerts_retired).toBe(
          '${{ foreach.item.journal_alerts_retired }}'
        );
      });

      it('keeps the tag step error message out of the journal', () => {
        expect(asInputs(stepIn(attachSteps, 'journal_alerts_retired')).message).not.toContain(
          'error.message'
        );
      });

      it('keeps its alert tags in sync with the review', () => {
        expect(attach.consts?.ad_correlated_tag).toBe(review.consts?.ad_correlated_tag);
        expect(attach.consts?.ad_fp_chain_tag).toBe(review.consts?.ad_fp_chain_tag);
      });

      const renderAttachTag = (inputs: Record<string, boolean>): Promise<string> =>
        createWorkflowLiquidEngine().parseAndRender(
          String(stepIn(attachSteps, 'resolve_alert_tag')?.with?.tag),
          { consts: attach.consts, inputs }
        );

      it('tags a handed-off continuation az:ad_correlated', async () => {
        expect(await renderAttachTag({ tag_correlated_alerts: true })).toBe('az:ad_correlated');
        expect(
          await renderAttachTag({ tag_fp_chain_alerts: true, tag_correlated_alerts: true })
        ).toBe('az:ad_correlated');
      });

      it('retries the tag write and then continues', () => {
        const onFailure = stepIn(attachSteps, 'tag_correlated_alerts')?.['on-failure'];

        expect(onFailure?.retry?.['max-attempts']).toBe(3);
        expect(onFailure?.continue).toBe(true);
      });

      it('tags and acknowledges only after the re-read says the handoff is approved', () => {
        const acknowledge = stepIn(attachSteps, 'acknowledge_correlated_alerts');
        const when =
          "${{ steps.wait_for_investigation.error == blank and steps.resolve_attach_row.output.row == 'handed_off' and inputs.alert_ids != blank }}";

        expect(acknowledge?.type).toBe('kibana.SetAlertsStatus');
        expect(acknowledge?.with?.status).toBe('acknowledged');
        expect(acknowledge?.if).toBe(when);
        expect(stepIn(attachSteps, 'tag_correlated_alerts')?.if).toBe(when);
        expect(acknowledge?.with?.query).toEqual({
          bool: {
            filter: [
              { ids: { values: '${{ inputs.alert_ids }}' } },
              { term: { 'kibana.alert.workflow_status': 'open' } },
            ],
          },
        });
      });

      it('records the continuation hosts and users on the matched investigation', () => {
        expect(stepIn(attachSteps, 'attach_impact')?.with?.conversationId).toBe(
          '{{ inputs.investigation_id }}'
        );
      });

      // Its default `entity_types` are the host and user the journal counts.
      it('collects impact entities with only the host and user types the journal counts', () => {
        expect(
          Object.keys(stepIn(attachSteps, 'collect_impact_entities')?.with ?? {}).sort()
        ).toEqual(['alert_ids', 'max_entities']);
      });

      // Rendered through the engine, because the message is a folded scalar whose
      // phrases the YAML source splits across lines.
      describe('the impact journal note', () => {
        const { collected, entities, liquid } = IMPACT_FIXTURE;
        const ALERT_IDS = ['alert-1', 'alert-2', 'alert-3'];
        const MERGED = "merged into this Investigation's impact.";

        const render = (
          steps: Record<string, unknown>,
          inputs: Record<string, unknown> = { alert_ids: ALERT_IDS, attack_discovery_id: 'ad-1' }
        ): Promise<string> =>
          liquid.parseAndRender(
            String(asInputs(stepIn(attachSteps, 'journal_impact_recorded')).message),
            { execution: { id: 'execution-1' }, inputs, steps }
          );

        it('says how many hosts and users this attack recorded, and that they were merged', async () => {
          expect(
            await render({
              attach_impact: { output: { entities } },
              collect_impact_entities: collected,
            })
          ).toBe(`Recorded impact from Attack Discovery ad-1: 2 hosts, 1 user, ${MERGED}`);
        });

        // A combined count reads as that many hosts in the investigation summary.
        it.each([
          ['one host and one user', entities.slice(0, 2), '1 host, 1 user'],
          ['only hosts', [entities[0], entities[2]], '2 hosts, 0 users'],
          ['only a user', [entities[1]], '0 hosts, 1 user'],
        ])('counts hosts and users separately: %s', async (_label, recorded, counts) => {
          expect(
            await render({
              attach_impact: { output: { entities: recorded } },
              collect_impact_entities: {
                output: { entities: recorded, total: recorded.length, truncated: false },
              },
            })
          ).toBe(`Recorded impact from Attack Discovery ad-1: ${counts}, ${MERGED}`);
        });

        // The attach returns the merged impact, which includes what the review recorded.
        it('counts what this attach found, not what the Investigation now holds', async () => {
          expect(
            await render({
              attach_impact: { output: { entities: [...entities, ...entities] } },
              collect_impact_entities: collected,
            })
          ).toBe(`Recorded impact from Attack Discovery ad-1: 2 hosts, 1 user, ${MERGED}`);
        });

        // `total` sums every type, so it would bring back the combined count.
        it('says when it recorded only the most alerted, without the combined total', async () => {
          expect(
            await render({
              attach_impact: { output: { entities } },
              collect_impact_entities: { output: { entities, total: 120, truncated: true } },
            })
          ).toBe(
            `Recorded impact from Attack Discovery ad-1: 2 hosts, 1 user (only its most alerted were recorded), ${MERGED}`
          );
        });

        it('says when the attach failed, without its message', async () => {
          expect(
            await render({
              attach_impact: { error: { message: 'internal detail', type: 'ApiError' } },
              collect_impact_entities: collected,
            })
          ).toBe('Could not record impact. See attach execution execution-1.');
        });

        it('says when the alerts could not be read', async () => {
          expect(
            await render({
              collect_impact_entities: { error: { message: 'security_exception', type: 'Error' } },
            })
          ).toBe(
            "Could not read the correlated alerts' hosts and users, so no impact was recorded. See attach execution execution-1."
          );
        });

        it('says when the attach was given no alerts', async () => {
          expect(await render({}, { attack_discovery_id: 'ad-1' })).toBe(
            'No impact recorded: the attach was given no correlated alerts.'
          );
        });

        it('says when there was nothing to record', async () => {
          expect(
            await render({
              collect_impact_entities: { output: { entities: [], total: 0, truncated: false } },
            })
          ).toBe('No impact recorded: the correlated alert(s) name no host or user.');
        });
      });

      it('does not run FP/TP analysis', () => {
        expect(JSON.stringify(attachSteps)).not.toContain(
          ALERTZERO_ATTACK_DISCOVERY_FP_TP_ANALYSIS_WORKFLOW_ID
        );
      });

      it('does not open the forensics proposal', () => {
        expect(JSON.stringify(attachSteps)).not.toContain(ALERTZERO_CREATE_PROPOSAL_WORKFLOW_ID);
      });
    });
  });
});
