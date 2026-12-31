/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import {
  ALERTZERO_HUNT_FIND_OR_CREATE_INVESTIGATION_WORKFLOW,
  ALERTZERO_HUNT_PACKAGE_REPORT_WORKFLOW,
  ALERTZERO_HUNT_PROPOSAL_GATE_WORKFLOW,
  ALERTZERO_HUNT_WORKFLOW,
  ALERTZERO_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_WORKFLOW,
} from '.';
import { createWorkflowLiquidEngine, parseDuration } from '../../../../common/utils';
import { WorkflowGraph } from '../../../../graph';
import type { WorkflowYaml } from '../../../../spec/schema';
import { ALERTZERO_JOURNAL_NOTE_WORKFLOW } from '../journal_note';

// Route-path and cross-package id checks (including the SYSTEM_SECURITY_HUNT_*
// cross-check) live in the alertzero PLUGIN's own hunt_children_contract.test.ts, not
// here: this package (kbn-workflows) is a generic platform package with no dependency on
// @kbn/alertzero-common (a security-solution-specific package; no other file in
// kbn-workflows imports runtime values from it, and adding one here is the wrong
// direction -- solution packages depend on platform packages, not the reverse). The
// plugin's test already safely imports both @kbn/workflows/managed and
// @kbn/alertzero-common, so that is where a real (non-mirrored) check against those
// constants belongs.

// The raw `parse(yaml)` tree, not WorkflowSchema's parsed output -- see
// attack_discovery_workflows.test.ts's identical note: the schema types nested step
// arrays as z.array(BaseStepSchema), which strips `with`/`tags`/`triggers` fields the
// schema itself doesn't define, so asserting against the schema's output would read
// `undefined` for everything this file checks.
interface TriggerInputProperty {
  type?: string;
  properties?: Record<string, unknown>;
}

interface TriggerInputSchema {
  properties?: Record<string, TriggerInputProperty>;
  required?: string[];
  additionalProperties?: boolean;
}

interface YamlStep {
  name: string;
  type?: string;
  with?: {
    result_report_intent_targets?: string;
    result_behaviors?: string;
    result_coverage_gaps?: string;
    report_intent_targets?: string;
    type?: string;
    render_inline?: boolean;
    'workflow-id'?: string;
    'run-as-mode'?: string;
    inputs?: Record<string, unknown>;
    path?: string;
    method?: string;
    body?: Record<string, unknown>;
  };
  if?: string;
  'on-failure'?: {
    continue?: boolean;
    retry?: { 'max-attempts'?: number; delay?: string };
  };
  steps?: YamlStep[];
}

interface YamlWorkflow {
  tags?: string[];
  outputs?: { properties?: Record<string, { type?: string }> };
  triggers?: Array<{ type: string; inputs?: TriggerInputSchema }>;
  steps: YamlStep[];
  settings?: { concurrency?: { key?: string; strategy?: string; max?: number } };
}

const flatten = (steps: YamlStep[]): YamlStep[] =>
  steps.flatMap((step) => [step, ...flatten(step.steps ?? [])]);

const worker = parse(
  ALERTZERO_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_WORKFLOW.yamlTemplate({
    settingsVersion: 1,
    autonomyLevel: 'manual',
    scheduleInterval: '4h',
  })
) as YamlWorkflow;
const findOrCreateInvestigation = parse(
  ALERTZERO_HUNT_FIND_OR_CREATE_INVESTIGATION_WORKFLOW.yaml
) as YamlWorkflow;
const hunt = parse(ALERTZERO_HUNT_WORKFLOW.yaml) as YamlWorkflow;
const packageReport = parse(ALERTZERO_HUNT_PACKAGE_REPORT_WORKFLOW.yaml) as YamlWorkflow;
const proposalGate = parse(ALERTZERO_HUNT_PROPOSAL_GATE_WORKFLOW.yaml) as YamlWorkflow;

const workerSteps = flatten(worker.steps);
const huntSteps = flatten(hunt.steps);
const packageReportSteps = flatten(packageReport.steps);
const proposalGateSteps = flatten(proposalGate.steps);

const stepIn = (steps: YamlStep[], name: string) => steps.find((step) => step.name === name);

// Evaluates a single `${{ }}` expression the way the engine does (same approach as
// coverage_review.test.ts's evaluateExpression / forensics_run_endpoint_analysis.test.ts's
// evaluate): strip the delimiters and run the real Liquid engine against a hand-built context.
const evaluateExpression = (expression: string, context: Record<string, unknown>): unknown => {
  const trimmed = expression.trim();
  if (!(trimmed.startsWith('${{') && trimmed.endsWith('}}'))) {
    throw new Error(`Expected \${{ }} expression, got: ${expression}`);
  }
  return createWorkflowLiquidEngine().evalValueSync(trimmed.slice(3, -2).trim(), context);
};

describe('Hunt Watch worker chain', () => {
  it('records the hunt run on both new and reused investigations before attaching findings', () => {
    const append = stepIn(findOrCreateInvestigation.steps, 'append_workflow_execution');
    expect(append?.type).toBe('investigations.appendWorkflowExecutionId');
    expect(append?.['on-failure']).toEqual({ continue: true });
    expect(append?.with).toEqual({
      conversationId: '{{ steps.find_or_create.output.investigationConversationId }}',
      workflowExecutionId: '{{ inputs.runId }}',
    });
    const names = findOrCreateInvestigation.steps.map(({ name }) => name);
    expect(names.indexOf('find_or_create')).toBeLessThan(
      names.indexOf('append_workflow_execution')
    );
    expect(names.indexOf('append_workflow_execution')).toBeLessThan(
      names.indexOf('attach_threat_report')
    );
  });

  // `render_inline` is the only thing that shows this card in the thread; the agent does not render it.
  it('attaches the threat report as an inline card', () => {
    const attach = stepIn(findOrCreateInvestigation.steps, 'attach_threat_report');

    expect(attach?.type).toBe('ai.attachment.add');
    expect(attach?.with?.type).toBe('security.threat');
    expect(attach?.with?.render_inline).toBe(true);
  });

  it.each([
    ['conv-1', 'exec-1', true],
    ['conv-1', '', false],
    ['', 'exec-1', false],
    [undefined, 'exec-1', false],
  ])(
    'only appends when a hunt conversation and run ID exist: %p, %p',
    (conversationId, runId, expected) => {
      const condition =
        stepIn(findOrCreateInvestigation.steps, 'append_workflow_execution')?.if ?? '';
      expect(
        evaluateExpression(condition, {
          inputs: { runId },
          steps: { find_or_create: { output: { investigationConversationId: conversationId } } },
        })
      ).toBe(expected);
    }
  );

  // 1b: the two feature children carry exactly the shared tag pair, and neither the
  // Worker-only watch tags.
  it.each([
    ['hunt_package_report', packageReport],
    ['hunt_proposal_gate', proposalGate],
  ])('%s is tagged exactly security + continuous-threat-hunt', (_name, yaml) => {
    expect(new Set(yaml.tags ?? [])).toEqual(new Set(['security', 'continuous-threat-hunt']));
  });

  it.each([
    ['hunt_package_report', packageReport],
    ['hunt_proposal_gate', proposalGate],
  ])('%s carries neither watch nor watch-hunt', (_name, yaml) => {
    expect(yaml.tags ?? []).not.toContain('watch');
    expect(yaml.tags ?? []).not.toContain('watch-hunt');
  });

  // Kept for what it still buys (see the YAML's own concurrency comment for what that is, and for
  // why it is not what keeps two runs from creating the same Proposal) — queued, not dropped, so a
  // racing run still packages rather than being silently lost.
  it('hunt_package_report serializes per report via a queued concurrency key', () => {
    expect(packageReport.settings?.concurrency).toEqual({
      key: 'hunt-package-report-{{ inputs.reportId }}',
      strategy: 'queue',
      max: 1,
    });
  });

  // A clean run whose dismissal was held (open Proposal) or failed closed (lookup error) must say
  // so in the summary, and a lookup failure must surface as run_incomplete like the mint-side one:
  // nothing waits to close that Investigation and no sweep retries it.
  describe('dismissHold wiring', () => {
    const dataSetWith = (name: string): Record<string, string> =>
      (stepIn(packageReportSteps, name)?.with ?? {}) as Record<string, string>;

    it('summarises each non-none dismissHold value', () => {
      const summary = dataSetWith('resolve_package_summary').package_summary;
      expect(summary).toContain("packaged.dismissHold == 'open_proposal'");
      expect(summary).toContain("packaged.dismissHold == 'check_failed'");
      // Held branches must precede the benign-close branch, or they would never render.
      expect(summary.indexOf("dismissHold == 'open_proposal'")).toBeLessThan(
        summary.indexOf('packaged.dismiss == true -%}')
      );
    });

    it('marks a dismissHold lookup failure as run_incomplete with a reason', () => {
      const { package_status: status, package_reason: reason } =
        dataSetWith('resolve_package_status');
      expect(status).toContain("output.dismissHold == 'check_failed'");
      expect(reason).toContain("output.dismissHold == 'check_failed'");
    });

    it('only closes the Investigation when packaging decided to dismiss', () => {
      expect(stepIn(packageReportSteps, 'dismiss_investigation_if_clean')?.if).toContain(
        'output.dismiss == true'
      );
    });
  });

  // 1e: each child's own declared trigger input schema is what the caller's payload is
  // checked against -- not a hand-typed copy of it that could drift from the real schema.
  describe('call-site inputs satisfy the declared child schema', () => {
    const requiredInputsOf = (child: YamlWorkflow): string[] =>
      child.triggers?.[0]?.inputs?.required ?? [];
    const declaredPropertiesOf = (child: YamlWorkflow): string[] =>
      Object.keys(child.triggers?.[0]?.inputs?.properties ?? {});
    const isClosed = (child: YamlWorkflow): boolean =>
      child.triggers?.[0]?.inputs?.additionalProperties === false;

    const assertSatisfies = (child: YamlWorkflow, callSiteInputs: Record<string, unknown>) => {
      const provided = Object.keys(callSiteInputs);
      const required = requiredInputsOf(child);
      const declared = declaredPropertiesOf(child);

      expect(required.filter((key) => !provided.includes(key))).toEqual([]);
      if (isClosed(child)) {
        expect(provided.filter((key) => !declared.includes(key))).toEqual([]);
      }
    };

    it('find_or_create_investigation call site', () => {
      assertSatisfies(
        findOrCreateInvestigation,
        stepIn(workerSteps, 'find_or_create_investigation')?.with?.inputs ?? {}
      );
    });

    it('hunt call site', () => {
      assertSatisfies(hunt, stepIn(workerSteps, 'hunt')?.with?.inputs ?? {});
    });

    it('package_report call site', () => {
      assertSatisfies(packageReport, stepIn(workerSteps, 'package_report')?.with?.inputs ?? {});
    });

    it('proposal_gate call site', () => {
      const dispatch = stepIn(
        flatten(stepIn(packageReportSteps, 'start_proposal_gates')?.steps ?? []),
        'dispatch_gate'
      );

      assertSatisfies(proposalGate, dispatch?.with?.inputs ?? {});
    });
  });

  // 1c/1d: uniqueness and workflow.execute-id resolution across the WHOLE registry are
  // proven in managed_workflow_definitions.test.ts ("registers all four hunt child ids
  // exactly once", "resolves every workflow.execute/executeAsync id the Worker's
  // rendered YAML references"); this just pins the ids these five files actually
  // resolve to, so a rename on one side (a child's own id constant) without the other
  // (the caller's workflow-id string) fails here instead of at runtime.
  it.each([
    ['find_or_create_investigation', ALERTZERO_HUNT_FIND_OR_CREATE_INVESTIGATION_WORKFLOW.id],
    ['hunt', ALERTZERO_HUNT_WORKFLOW.id],
    ['package_report', ALERTZERO_HUNT_PACKAGE_REPORT_WORKFLOW.id],
  ] as const)('the Worker dispatches %s by its registered id', (stepName, id) => {
    expect(stepIn(workerSteps, stepName)?.with?.['workflow-id']).toBe(id);
  });

  describe('the sweep gate', () => {
    const renderedWorker = ALERTZERO_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_WORKFLOW.yamlTemplate({
      settingsVersion: 1,
      autonomyLevel: 'manual',
      scheduleInterval: '4h',
    });

    it('renders with no technology placeholder, const, or child input', () => {
      expect(renderedWorker).not.toMatch(/__WORKER_TECHNOLOG/i);
      expect(renderedWorker).not.toMatch(/__WORKER_[A-Z_]+__/);
      expect(stepIn(workerSteps, 'hunt')?.with?.inputs).not.toHaveProperty('technology');
      expect(hunt.triggers?.[0]?.inputs?.properties).not.toHaveProperty('technology');
    });

    it('reads the single scope status, and only ok or degraded lets the sweep proceed', () => {
      const gate = stepIn(workerSteps, 'resolve_index_scope_gate') as YamlStep & {
        with: { index_scope_blocked: string };
      };

      // A missing output (an errored call) matches neither status, so it reads as blocked.
      expect(gate.with.index_scope_blocked).toBe(
        "${{ steps.check_index_scope.output.status != 'ok' and steps.check_index_scope.output.status != 'degraded' }}"
      );
      expect(stepIn(workerSteps, 'count_index_scope_statuses')).toBeUndefined();
    });
  });

  // A clean run attaches no SSE, so the coordinator's Tier 2 targets and executed behaviors
  // reach packaging only as inputs threaded hunt -> Worker -> packaging child -> step.
  describe('the coordinator result handed to packaging', () => {
    const resultVariables = () =>
      huntSteps.find((step) => step.with?.result_report_intent_targets !== undefined)?.with ?? {};
    const workerInputs = () => stepIn(workerSteps, 'package_report')?.with?.inputs ?? {};
    const decideInputs = () => stepIn(packageReportSteps, 'decide_and_package')?.with ?? {};

    it('declares the coordinator results as hunt outputs', () => {
      expect(Object.keys(hunt.outputs?.properties ?? {})).toEqual(
        expect.arrayContaining(['report_intent_targets', 'behaviors'])
      );
    });

    it('declares behaviors as an array', () => {
      expect(hunt.outputs?.properties?.behaviors?.type).toBe('array');
    });

    it.each([
      ['a report match', ['logs-aws.cloudtrail-*'], ['logs-aws.cloudtrail-*']],
      ['no coordinator output', undefined, []],
    ])('reads report_intent_targets as an array for %s (%p)', (_name, value, expected) => {
      expect(
        evaluateExpression(resultVariables().result_report_intent_targets as string, {
          steps: {
            read_hunt_result: value
              ? { output: { data: { result: { report_intent_targets: value } } } }
              : undefined,
          },
        })
      ).toEqual(expected);
    });

    describe('coverage_gaps', () => {
      const gap = (id: string) => ({
        reason: 'unknown_technique_id',
        detail: id,
        technique_id: id,
      });
      const gapsOutput = (result: Record<string, unknown> | undefined) =>
        evaluateExpression(resultVariables().result_coverage_gaps as string, {
          steps: {
            read_hunt_result: result ? { output: { data: { result } } } : undefined,
          },
        });

      it('concatenates the coordinator, Tier 1 and Tier 2 gaps, coordinator first', () => {
        expect(
          gapsOutput({
            incomplete: [gap('C')],
            tier1: { incomplete: [gap('T1')] },
            tier2: { incomplete: [gap('T2')] },
          })
        ).toEqual([gap('C'), gap('T1'), gap('T2')]);
      });

      it.each([
        [
          'no coordinator gaps',
          { tier1: { incomplete: [gap('T1')] }, tier2: { incomplete: [gap('T2')] } },
          ['T1', 'T2'],
        ],
        [
          'no Tier 1 gaps',
          { incomplete: [gap('C')], tier1: {}, tier2: { incomplete: [gap('T2')] } },
          ['C', 'T2'],
        ],
        [
          'no Tier 2 (it never ran)',
          { incomplete: [gap('C')], tier1: { incomplete: [gap('T1')] } },
          ['C', 'T1'],
        ],
      ])('renders %s without error', (_name, result, expected) => {
        expect(
          (gapsOutput(result) as Array<{ technique_id: string }>).map((entry) => entry.technique_id)
        ).toEqual(expected);
      });

      it.each([
        ['every list nil', {}],
        ['no read at all', undefined],
      ])('is an empty array with %s', (_name, result) => {
        expect(gapsOutput(result)).toEqual([]);
      });

      it('bounds the list at 100 and keeps the coordinator gaps ahead of technique gaps', () => {
        const many = Array.from({ length: 150 }, (_, index) => gap(`T${index}`));
        const bounded = gapsOutput({
          incomplete: [{ reason: 'input_truncated', detail: 'prefix only' }],
          tier2: { incomplete: many },
        }) as Array<{ reason: string }>;
        expect(bounded).toHaveLength(100);
        expect(bounded[0].reason).toBe('input_truncated');
      });

      describe('for a hunt that did not finish', () => {
        const unfinishedStep = () => stepIn(huntSteps, 'resolve_unfinished_gap');
        // Runs the gated step the way the engine does (its rendered `with` becomes its output),
        // then reads the hunt's coverage_gaps output.
        const gapsAfter = (steps: Record<string, unknown>) => {
          const step = unfinishedStep();
          const ran = step !== undefined && evaluateExpression(step.if ?? '', { steps }) === true;
          return evaluateExpression(resultVariables().result_coverage_gaps as string, {
            steps: { ...steps, ...(ran ? { resolve_unfinished_gap: { output: step.with } } : {}) },
          }) as Array<{ reason: string }>;
        };
        const started = { output: { run_id: 'run-1', result_attachment_id: 'att-1' } };
        const reasons = (steps: Record<string, unknown>) =>
          gapsAfter(steps).map(({ reason }) => reason);

        it('reports that the hunt did not finish when the poll ended on a run still running', () => {
          expect(
            reasons({
              run_hunt_coordinator: started,
              read_hunt_result: { output: { data: { state: 'running' } } },
            })
          ).toEqual(['hunt_unfinished']);
        });

        it.each([
          ['the run reported failure', { output: { data: { state: 'failed' } } }],
          ['every read failed', undefined],
        ])('reports no such gap when %s', (_name, read) => {
          expect(
            reasons({
              run_hunt_coordinator: started,
              ...(read ? { read_hunt_result: read } : {}),
            })
          ).toEqual([]);
        });

        it('reports no such gap for a finished run, only its own gaps', () => {
          expect(
            reasons({
              run_hunt_coordinator: started,
              read_hunt_result: {
                output: { data: { state: 'completed', result: { incomplete: [gap('C')] } } },
              },
            })
          ).toEqual(['unknown_technique_id']);
        });

        it('reports no such gap when the coordinator never started', () => {
          expect(reasons({ run_hunt_coordinator: { error: { message: 'HTTP 500' } } })).toEqual([]);
        });
      });
    });

    it('reads behaviors as an empty array when Tier 2 never ran', () => {
      expect(
        evaluateExpression(resultVariables().result_behaviors as string, {
          steps: {
            read_hunt_result: { output: { data: { result: { report_intent_targets: [] } } } },
          },
        })
      ).toEqual([]);
    });

    const behaviorsOutput = (behaviors: unknown[]) =>
      evaluateExpression(resultVariables().result_behaviors as string, {
        steps: { read_hunt_result: { output: { data: { result: { tier2: { behaviors } } } } } },
      });
    const executedBehavior = (technique_id: string) => ({
      technique_id,
      execution: { executed: true, row_count: 0, hit: false },
    });

    it('reads the executed behaviors from the coordinator Tier 2 result', () => {
      expect(behaviorsOutput([executedBehavior('T1110')])).toEqual([executedBehavior('T1110')]);
    });

    it('leaves out behaviors that did not execute', () => {
      expect(
        behaviorsOutput([
          { technique_id: 'T1078' },
          { technique_id: 'T1059', execution: { executed: false, row_count: 0, hit: false } },
          executedBehavior('T1110'),
        ])
      ).toEqual([executedBehavior('T1110')]);
    });

    it('keeps an executed behavior that follows more than 20 unexecuted ones', () => {
      const unexecuted = Array.from({ length: 25 }, (_, i) => ({ technique_id: `T${i}` }));

      expect(behaviorsOutput([...unexecuted, executedBehavior('T1110')])).toEqual([
        executedBehavior('T1110'),
      ]);
    });

    it('caps the executed behaviors at the 20 packaging accepts', () => {
      const executed = Array.from({ length: 25 }, (_, i) => executedBehavior(`T${i}`));

      expect((behaviorsOutput(executed) as unknown[]).length).toBe(20);
    });

    it('forwards the report-intent targets and behaviors from the hunt output into the packaging call', () => {
      expect(['reportIntentTargets', 'behaviors'].map((key) => key in workerInputs())).toEqual([
        true,
        true,
      ]);
    });

    it('reads the packaging call inputs as empty arrays when the hunt output is missing', () => {
      expect(
        evaluateExpression(workerInputs().reportIntentTargets as string, {
          steps: { hunt: { output: undefined } },
        })
      ).toEqual([]);
    });

    it('declares the two inputs on the packaging child without requiring them', () => {
      const inputs = packageReport.triggers?.[0]?.inputs;

      expect(
        ['reportIntentTargets', 'behaviors'].map(
          (key) => key in (inputs?.properties ?? {}) && !(inputs?.required ?? []).includes(key)
        )
      ).toEqual([true, true]);
    });

    it('forwards the two inputs from the packaging child into the step', () => {
      expect(['reportIntentTargets', 'behaviors'].map((key) => key in decideInputs())).toEqual([
        true,
        true,
      ]);
    });
  });

  it('the packaging child dispatches the gate by its registered id', () => {
    const dispatch = stepIn(
      flatten(stepIn(packageReportSteps, 'start_proposal_gates')?.steps ?? []),
      'dispatch_gate'
    );

    expect(dispatch?.with?.['workflow-id']).toBe(ALERTZERO_HUNT_PROPOSAL_GATE_WORKFLOW.id);
  });

  // The gate's settlement predicate lives entirely in Liquid (resolve_settlement_counts ->
  // resolve_settled -> close_if_settled's `if`), so it has no TypeScript step handler to unit
  // test directly -- evaluated here against the real YAML the way the engine would, same
  // approach coverage_review.test.ts's evaluateMarkProcessed uses for its own chained
  // data.set -> if. Covers elastic/security-team#19773's two counting bugs: the requery
  // pagination fix (status-scoped `total` reads replacing a truncated page) and the
  // pending/executing fail-closed default (a failed status read must never be
  // indistinguishable from "nothing outstanding").
  describe('proposal gate settlement predicate', () => {
    const settlementCounts = stepIn(proposalGateSteps, 'resolve_settlement_counts')?.with as
      | Record<string, string>
      | undefined;
    const settledWith = stepIn(proposalGateSteps, 'resolve_settled')?.with as
      | Record<string, string>
      | undefined;
    const closeIf = stepIn(proposalGateSteps, 'close_if_settled')?.if;

    // `undefined` models `on-failure: continue: true` swallowing a failed read: the step
    // entry exists with an `error`, but no `output` -- never a missing step entry entirely.
    type RequeryOutcome = { total: number } | undefined;

    const evaluateSettlement = ({
      created,
      createdRetry,
      pending,
      pendingRetry,
      executing,
      executingRetry,
      expectedProposalCount,
    }: {
      created?: RequeryOutcome;
      createdRetry?: RequeryOutcome;
      pending?: RequeryOutcome;
      pendingRetry?: RequeryOutcome;
      executing?: RequeryOutcome;
      executingRetry?: RequeryOutcome;
      expectedProposalCount: number;
    }) => {
      const asStepResult = (outcome: RequeryOutcome) =>
        outcome ? { output: outcome } : { error: { message: 'request failed' } };

      const stepsContext = {
        steps: {
          requery_created: asStepResult(created),
          requery_created_retry: asStepResult(createdRetry),
          requery_pending: asStepResult(pending),
          requery_pending_retry: asStepResult(pendingRetry),
          requery_executing: asStepResult(executing),
          requery_executing_retry: asStepResult(executingRetry),
        },
        inputs: { expectedProposalCount },
      };

      const createdCount = evaluateExpression(settlementCounts!.created_count, stepsContext);
      const pendingCount = evaluateExpression(settlementCounts!.pending_count, stepsContext);
      const executingCount = evaluateExpression(settlementCounts!.executing_count, stepsContext);

      const settlementContext = {
        variables: {
          created_count: createdCount,
          pending_count: pendingCount,
          executing_count: executingCount,
        },
        inputs: { expectedProposalCount },
      };

      const settled = evaluateExpression(settledWith!.settled, settlementContext);
      const closes = evaluateExpression(closeIf!, { variables: { settled } });

      return { createdCount, pendingCount, executingCount, settled, closes };
    };

    it('settles and closes once every count confirms clean, including a genuine zero', () => {
      const result = evaluateSettlement({
        created: { total: 3 },
        createdRetry: { total: 3 },
        pending: { total: 0 },
        pendingRetry: { total: 0 },
        executing: { total: 0 },
        executingRetry: { total: 0 },
        expectedProposalCount: 3,
      });

      // Pins that a successful `total: 0` stays 0 rather than falling through to the
      // fail-closed `default: 1` -- only a missing (failed) read should ever do that.
      expect(result).toEqual({
        createdCount: 3,
        pendingCount: 0,
        executingCount: 0,
        settled: true,
        closes: true,
      });
    });

    it('does not close when a page beyond the first 100 still has a pending Proposal', () => {
      // The bug this ticket fixes: before the pagination fix, pending/executing were tallied
      // by filtering a `size: 100` page client-side, which could never see a pending Proposal
      // past that page. `total` from a status-scoped query is unaffected by page size, so a
      // large count here still settles correctly only once it is genuinely 0.
      const result = evaluateSettlement({
        created: { total: 140 },
        pending: { total: 1 },
        executing: { total: 0 },
        expectedProposalCount: 3,
      });

      expect(result.pendingCount).toBe(1);
      expect(result.settled).toBe(false);
      expect(result.closes).toBe(false);
    });

    it('fails closed, not open, when both pending reads fail', () => {
      // The regression this guards: before the fail-closed default, a failed pending pair
      // collapsed to a literal 0 (same as "nothing pending"), and a correctly-read
      // created_count/executing_count could still satisfy the rest of the predicate --
      // closing the Investigation over a Proposal this gate simply failed to observe.
      const result = evaluateSettlement({
        created: { total: 3 },
        executing: { total: 0 },
        expectedProposalCount: 3,
      });

      expect(result.pendingCount).toBe(1);
      expect(result.settled).toBe(false);
      expect(result.closes).toBe(false);
    });

    it('fails closed, not open, when both executing reads fail', () => {
      const result = evaluateSettlement({
        created: { total: 3 },
        pending: { total: 0 },
        expectedProposalCount: 3,
      });

      expect(result.executingCount).toBe(1);
      expect(result.settled).toBe(false);
      expect(result.closes).toBe(false);
    });

    it('does not settle when both creation reads fail, even with nothing pending or executing', () => {
      // created_count's own `default: 0` needs no fail-closed sentinel: a 0 created count
      // essentially never clears `>= expectedProposalCount`, so a failed creation pair already
      // blocks settlement the same way it did before the requery was split into three pairs.
      const result = evaluateSettlement({
        pending: { total: 0 },
        executing: { total: 0 },
        expectedProposalCount: 3,
      });

      expect(result.createdCount).toBe(0);
      expect(result.settled).toBe(false);
      expect(result.closes).toBe(false);
    });

    it('falls back to the first read when only the retry fails', () => {
      const result = evaluateSettlement({
        created: { total: 3 },
        pending: { total: 0 },
        executing: { total: 0 },
        expectedProposalCount: 3,
      });

      expect(result).toEqual({
        createdCount: 3,
        pendingCount: 0,
        executingCount: 0,
        settled: true,
        closes: true,
      });
    });
  });

  // Polled `state` is the sentinel (not "start answered"); give-up / failed → failed, not partial.
  describe('hunt — result status from the polled envelope', () => {
    const variables = stepIn(huntSteps, 'resolve_result_status')?.with as Record<string, string>;
    const liquid = createWorkflowLiquidEngine();
    const render = (
      template: string,
      readOutput: unknown,
      writeEvidenceError?: string,
      settledByCap?: boolean,
      gaveUpWrite?: Record<string, unknown>
    ): string =>
      liquid
        .parseAndRenderSync(template, {
          inputs: { investigationConversationId: 'conv-1' },
          execution: { id: 'exec-1' },
          steps: {
            run_hunt_coordinator: {
              output: { run_id: 'run-1', state: 'running', result_attachment_id: 'att-1' },
            },
            ...(readOutput === undefined ? {} : { read_hunt_result: { output: readOutput } }),
            ...(writeEvidenceError === undefined
              ? settledByCap === undefined
                ? {}
                : { write_evidence: { output: { acknowledged: true, settledByCap } } }
              : { write_evidence: { error: { message: writeEvidenceError } } }),
            ...(gaveUpWrite === undefined ? {} : { write_evidence_gave_up: gaveUpWrite }),
          },
        })
        .trim();
    const status = (readOutput: unknown, writeEvidenceError?: string, settledByCap?: boolean) =>
      render(variables.result_status, readOutput, writeEvidenceError, settledByCap);
    const reason = (readOutput: unknown, writeEvidenceError?: string, settledByCap?: boolean) =>
      render(variables.result_reason, readOutput, writeEvidenceError, settledByCap);

    const LIMIT_REASON =
      'Hunt coordinator did not finish before the hunt child stopped polling after 108 reads, 10s apart (20 to 27 minutes); see hunt execution exec-1.';

    it('is success with no reason for a completed, complete run', () => {
      const completed = { data: { state: 'completed', result: { completeness: 'complete' } } };
      expect(status(completed)).toBe('success');
      expect(reason(completed)).toBe('');
    });

    it('is partial for a completed run that was incomplete but retryable', () => {
      const completed = {
        data: {
          state: 'completed',
          result: { completeness: 'incomplete_retryable', message: 'Tier 2 timed out' },
        },
      };
      expect(status(completed)).toBe('partial');
      expect(reason(completed)).toContain('incomplete but retryable (Tier 2 timed out)');
    });

    it('is retired_incomplete for a retryable run a bound settled, naming both bounds', () => {
      const completed = {
        data: {
          state: 'completed',
          result: { completeness: 'incomplete_retryable', message: 'Tier 2 timed out' },
        },
      };
      expect(status(completed, undefined, true)).toBe('retired_incomplete');
      expect(reason(completed, undefined, true)).toBe(
        "The hunt was incomplete (Tier 2 timed out) and the report is retired without having been fully searched, because 3 attempts in a row ended unfinished or incomplete, or because the report's coverage ledger is full. Its executed searches are recorded, and its evidence is marked incomplete rather than clean unless it keeps an earlier result."
      );
      expect(status(completed, undefined, false)).toBe('partial');
    });

    it('is partial for a retryable run the write recorded nothing for, with no claim it stays eligible', () => {
      const completed = {
        data: {
          state: 'completed',
          result: { completeness: 'incomplete_retryable', message: 'Tier 2 timed out' },
        },
      };
      const context = {
        inputs: { investigationConversationId: 'conv-1' },
        execution: { id: 'exec-1' },
        steps: {
          run_hunt_coordinator: { output: {} },
          read_hunt_result: { output: completed },
          write_evidence: {
            output: { acknowledged: true, settledByCap: false, keptHit: false, recorded: false },
          },
        },
      };

      expect(liquid.parseAndRenderSync(variables.result_status, context).trim()).toBe('partial');
      expect(liquid.parseAndRenderSync(variables.result_reason, context).trim()).toBe(
        'The hunt was incomplete but retryable (Tier 2 timed out), and nothing was recorded on the report, so it is unchanged: a later sweep hunts it again unless an earlier run already settled it.'
      );
    });

    it('is retired_incomplete for a ledger-settled retryable run with a confirmed hit, partial otherwise', () => {
      const completed = {
        data: {
          state: 'completed',
          result: {
            completeness: 'incomplete_retryable',
            has_confirmed_hit: true,
            message: 'Tier 2 timed out',
          },
        },
      };
      expect(status(completed, undefined, true)).toBe('retired_incomplete');
      expect(status(completed, undefined, false)).toBe('partial');
    });

    // What the coordinator writes when both tiers ran and the scope dropped an index.
    const BOTH_TIERS_MESSAGE =
      'IOC Hunt: environment_hits_found. Behavior Hunt: behaviors_proposed (3 proposed, 1 coverage gap(s)). The default data view names `custom-edr-1`, which this hunt could not read (no read access, not found, or closed), so the hunt never searched there.';
    const incompleteFinal = (hasConfirmedHit: boolean) => ({
      data: {
        state: 'completed',
        result: {
          completeness: 'incomplete_final',
          has_confirmed_hit: hasConfirmedHit,
          message: BOTH_TIERS_MESSAGE,
        },
      },
    });

    it('is retired_incomplete for a settled incomplete_final run with no hit', () => {
      expect(status(incompleteFinal(false))).toBe('retired_incomplete');
      expect(reason(incompleteFinal(false))).toContain(
        'retired without having been fully searched; its executed searches are recorded'
      );
    });

    it('is retired_incomplete for a settled incomplete_final run with a confirmed hit', () => {
      expect(status(incompleteFinal(true))).toBe('retired_incomplete');
      // The write records `hit` for this run, so the no-hit wording about evidence "marked
      // incomplete rather than clean" would be false here.
      expect(reason(incompleteFinal(true))).toBe(
        `The confirmed hit was recorded on the report, but the hunt left a gap a later run could not close (${BOTH_TIERS_MESSAGE}), so the report is retired without having been fully searched; its executed searches are recorded.`
      );
    });

    it('stays partial for an incomplete_final run with a confirmed hit whose evidence write failed', () => {
      expect(status(incompleteFinal(true), 'write failed: 503')).toBe('partial');
      expect(reason(incompleteFinal(true), 'write failed: 503')).toContain(
        'could not be recorded on the report (write failed: 503)'
      );
    });

    it('stays partial, quoting the error, when the evidence write failed and the gate was not stamped', () => {
      expect(status(incompleteFinal(false), 'write failed: 503')).toBe('partial');
      expect(reason(incompleteFinal(false), 'write failed: 503')).toContain(
        'could not be recorded on the report (write failed: 503)'
      );
      expect(reason(incompleteFinal(false), 'write failed: 503')).toContain(
        'stays eligible for a later sweep'
      );
    });

    it('stays partial for incomplete_retryable whatever the evidence write did', () => {
      const retryable = {
        data: {
          state: 'completed',
          result: { completeness: 'incomplete_retryable', message: 'x' },
        },
      };
      expect(status(retryable)).toBe('partial');
      expect(status(retryable, 'boom')).toBe('partial');
    });

    it('is failed with the fixed limit reason when the poll ends on a run still running', () => {
      const running = { data: { state: 'running' } };
      expect(status(running)).toBe('failed');
      expect(reason(running)).toBe(LIMIT_REASON);
    });

    it('is failed with the fixed limit reason when every read failed and nothing was ever read', () => {
      expect(status(undefined)).toBe('failed');
      expect(reason(undefined)).toBe(LIMIT_REASON);
    });

    it('is failed with the envelope message when the run reported failure', () => {
      const failed = { data: { state: 'failed', error: { message: 'Hunt coordinator failed' } } };
      expect(status(failed)).toBe('failed');
      expect(reason(failed)).toBe('Hunt coordinator failed');
    });

    describe('a hunt that did not finish, counted toward the retry bound', () => {
      const running = { data: { state: 'running' } };
      const failed = { data: { state: 'failed', error: { message: 'Hunt coordinator failed' } } };
      const counted = { output: { acknowledged: true, settledByCap: false } };
      const retired = { output: { acknowledged: true, settledByCap: true } };
      const gaveUpStatus = (readOutput: unknown, gaveUpWrite: Record<string, unknown>) =>
        render(variables.result_status, readOutput, undefined, undefined, gaveUpWrite);
      const gaveUpReason = (readOutput: unknown, gaveUpWrite: Record<string, unknown>) =>
        render(variables.result_reason, readOutput, undefined, undefined, gaveUpWrite);

      const COUNTED_NOTE =
        'This attempt did not finish and counts toward retiring the report: it stays eligible for a later sweep and is retired as incomplete after 3 attempts in a row end unfinished or incomplete.';
      const RETIRED_NOTE =
        'This report is retired as incomplete: 3 attempts in a row ended unfinished or incomplete, so no later sweep selects it, and a manual run targeting it replays it.';

      it('stays failed and says the report stays eligible, with attempts bounded', () => {
        expect(gaveUpStatus(running, counted)).toBe('failed');
        expect(gaveUpReason(running, counted)).toBe(`${COUNTED_NOTE} ${LIMIT_REASON}`);
      });

      it('is retired_incomplete when the attempt retired the report', () => {
        expect(gaveUpStatus(running, retired)).toBe('retired_incomplete');
        expect(gaveUpReason(running, retired)).toBe(`${RETIRED_NOTE} ${LIMIT_REASON}`);
      });

      describe('on a report that keeps a hit an earlier run recorded', () => {
        const write = (settledByCap: boolean, keptHit: boolean, recorded = true) => ({
          output: { acknowledged: true, settledByCap, keptHit, recorded },
        });
        const hit = (gaveUpWrite: Record<string, unknown>) =>
          evaluateExpression(variables.result_hit, {
            steps: { read_hunt_result: { output: running }, write_evidence_gave_up: gaveUpWrite },
          });
        const UNCHANGED_NOTE =
          'This attempt did not finish and nothing was recorded: the report was already settled by an earlier run, so it is unchanged. No later sweep selects it, and a manual run targeting it replays it.';

        it.each([
          [
            'not retiring',
            write(false, true),
            'failed',
            'This attempt did not finish and recorded no new result, and the report keeps the confirmed hit an earlier run recorded. The attempt counts toward retiring the report: it stays eligible for a later sweep and is retired, keeping that hit, after 3 attempts in a row end unfinished or incomplete.',
          ],
          [
            'retiring',
            write(true, true),
            'retired_incomplete',
            'This attempt did not finish and recorded no new result. The report is retired and keeps the confirmed hit an earlier run recorded: 3 attempts in a row ended unfinished or incomplete, so no later sweep selects it, and a manual run targeting it replays it.',
          ],
          [
            'already settled',
            write(false, true, false),
            'failed',
            'This attempt did not finish and nothing was recorded: the report was already settled by an earlier run, so it is unchanged and keeps the confirmed hit an earlier run recorded. No later sweep selects it, and a manual run targeting it replays it.',
          ],
        ])(
          'says the report keeps the hit and reports it when %s',
          (_name, gaveUpWrite, expectedStatus, note) => {
            expect(gaveUpStatus(running, gaveUpWrite)).toBe(expectedStatus);
            expect(gaveUpReason(running, gaveUpWrite)).toBe(`${note} ${LIMIT_REASON}`);
            expect(gaveUpReason(running, gaveUpWrite)).not.toContain('unknown whether');
            expect(hit(gaveUpWrite)).toBe(true);
          }
        );

        it.each([
          ['not retiring', write(false, false), 'failed', COUNTED_NOTE],
          ['retiring', write(true, false), 'retired_incomplete', RETIRED_NOTE],
          ['already settled', write(false, false, false), 'failed', UNCHANGED_NOTE],
        ])(
          'keeps the hit-free wording and reports no hit when there is none and it is %s',
          (_name, gaveUpWrite, expectedStatus, note) => {
            expect(gaveUpStatus(running, gaveUpWrite)).toBe(expectedStatus);
            expect(gaveUpReason(running, gaveUpWrite)).toBe(`${note} ${LIMIT_REASON}`);
            expect(gaveUpReason(running, gaveUpWrite)).not.toContain('confirmed hit');
            expect(hit(gaveUpWrite)).toBe(false);
          }
        );
      });

      describe('on a report an earlier run already settled', () => {
        const unchanged = {
          output: { acknowledged: true, settledByCap: false, keptHit: false, recorded: false },
        };
        const countedAndRecorded = {
          output: { acknowledged: true, settledByCap: false, keptHit: false, recorded: true },
        };
        const UNCHANGED_NOTE =
          'This attempt did not finish and nothing was recorded: the report was already settled by an earlier run, so it is unchanged. No later sweep selects it, and a manual run targeting it replays it.';

        it('says nothing was recorded and the report is unchanged, with no claim it counts or stays eligible', () => {
          expect(gaveUpStatus(running, unchanged)).toBe('failed');
          expect(gaveUpReason(running, unchanged)).toBe(`${UNCHANGED_NOTE} ${LIMIT_REASON}`);
          expect(gaveUpReason(running, unchanged)).not.toContain('counts toward');
          expect(gaveUpReason(running, unchanged)).not.toContain('eligible');
        });

        it('keeps the counted claim for an attempt the route recorded', () => {
          expect(gaveUpStatus(running, countedAndRecorded)).toBe('failed');
          expect(gaveUpReason(running, countedAndRecorded)).toBe(`${COUNTED_NOTE} ${LIMIT_REASON}`);
        });
      });

      it('quotes only the envelope message for a failed run, which records no attempt', () => {
        expect(gaveUpStatus(failed, counted)).toBe('failed');
        expect(gaveUpReason(failed, counted)).toBe('Hunt coordinator failed');
      });

      it('stays failed, quoting the error, when the attempt could not be recorded', () => {
        const writeFailed = { error: { message: 'HTTP 500: write failed' } };
        expect(gaveUpStatus(running, writeFailed)).toBe('failed');
        expect(gaveUpReason(running, writeFailed)).toBe(
          `This attempt did not finish and could not be recorded on the report (HTTP 500: write failed), so the report stays eligible for a later sweep. ${LIMIT_REASON}`
        );
      });

      it('headlines the run as unfinished rather than as never run', () => {
        expect(render(variables.result_headline, running)).toBe('hunt did not finish');
        expect(render(variables.result_headline, failed)).toBe('hunt did not finish');
        expect(render(variables.result_headline, undefined)).toBe('hunt did not finish');
        // A finished run with no headline keeps the fallback it had before give-ups existed.
        expect(
          render(variables.result_headline, { data: { state: 'completed', result: {} } })
        ).toBe('hunt did not run');
        expect(
          liquid
            .parseAndRenderSync(variables.result_headline, {
              steps: { run_hunt_coordinator: { error: { message: 'HTTP 500' } } },
            })
            .trim()
        ).toBe('hunt did not run');
      });
    });

    it('still names the missing Investigation first, before any envelope state', () => {
      const rendered = liquid
        .parseAndRenderSync(variables.result_reason, {
          inputs: { investigationConversationId: '' },
          execution: { id: 'exec-1' },
          steps: {},
        })
        .trim();
      expect(rendered).toContain('no Investigation available');
    });

    it('still quotes the start error when the start call itself failed', () => {
      const rendered = liquid
        .parseAndRenderSync(variables.result_reason, {
          inputs: { investigationConversationId: 'conv-1' },
          execution: { id: 'exec-1' },
          steps: { run_hunt_coordinator: { error: { message: 'HTTP 500: {"message":"x"}' } } },
        })
        .trim();
      expect(rendered).toBe('HTTP 500: {"message":"x"}');
    });
  });

  describe('hunt — write_evidence_gave_up', () => {
    const step = stepIn(huntSteps, 'write_evidence_gave_up');
    const runs = (steps: Record<string, unknown>): unknown =>
      evaluateExpression(step?.if ?? '', { steps });
    const started = { output: { run_id: 'run-1', result_attachment_id: 'att-1' } };

    it('records the attempt when the poll ended on a run still running', () => {
      expect(
        runs({
          run_hunt_coordinator: started,
          read_hunt_result: { output: { data: { state: 'running' } } },
        })
      ).toBe(true);
    });

    // Either can be an outage rather than the report, so neither uses up an attempt.
    it('records nothing when the run reported failure', () => {
      expect(
        runs({
          run_hunt_coordinator: started,
          read_hunt_result: { output: { data: { state: 'failed' } } },
        })
      ).toBe(false);
    });

    it('records nothing when every read failed and nothing was ever read', () => {
      expect(runs({ run_hunt_coordinator: started })).toBe(false);
    });

    it('leaves a finished run to write_evidence', () => {
      expect(
        runs({
          run_hunt_coordinator: started,
          read_hunt_result: { output: { data: { state: 'completed' } } },
        })
      ).toBe(false);
    });

    it('records nothing when the coordinator never started', () => {
      expect(runs({ run_hunt_coordinator: { error: { message: 'HTTP 500' } } })).toBe(false);
    });
  });

  // The contract test compares YAML fields. This builds the engine's execution graph, so the
  // poll loop's constructs (while + max-iterations + timeout around a nested if) are known to
  // compile, and the loop is wired to exit by `continue` rather than fail when it hits the limit.
  describe('hunt — poll loop as the engine compiles it', () => {
    const graph = WorkflowGraph.fromWorkflowDefinition(hunt as unknown as WorkflowYaml);

    // The values themselves are pinned in the alertzero hunt children contract test.
    it('exits the poll by continue at its read limit, backstopped by a timeout zone', () => {
      const poll = stepIn(huntSteps, 'poll_hunt_coordinator') as unknown as {
        'max-iterations': { limit: number };
        timeout: string;
      };
      expect(graph.getNode('exitWhile_poll_hunt_coordinator')).toMatchObject({
        type: 'exit-while',
        maxIterations: poll['max-iterations'].limit,
        onLimit: 'continue',
      });
      expect(graph.getNode('enterTimeoutZone_poll_hunt_coordinator')).toMatchObject({
        type: 'enter-timeout-zone',
        timeout: poll.timeout,
        stepType: 'step_level_timeout',
      });
    });

    // A read plus the 10s wait took 11s to 15s per iteration in live runs.
    const FASTEST_ITERATION_MS = 11_000;
    const SLOWEST_ITERATION_MS = 15_000;
    // What a workflow with no `settings.timeout` runs under: `DEFAULT_WORKFLOW_TIMEOUT` in the
    // workflows_execution_engine plugin's `server/default_workflow_settings.ts`.
    const ENGINE_DEFAULT_WORKFLOW_TIMEOUT = '6h';

    it('waits 20 to 27 minutes, ends on the read limit before its timeout, and fits every enclosing limit', () => {
      interface Limited {
        timeout?: string;
        'branch-timeout'?: string;
      }
      const poll = stepIn(huntSteps, 'poll_hunt_coordinator') as unknown as {
        'max-iterations': { limit: number };
        timeout: string;
      };
      const settingsTimeout = (workflow: YamlWorkflow) =>
        (workflow.settings as { timeout?: string } | undefined)?.timeout ??
        ENGINE_DEFAULT_WORKFLOW_TIMEOUT;
      const fanOut = stepIn(worker.steps, 'report_fan_out') as unknown as Limited;
      const huntCall = stepIn(workerSteps, 'hunt') as unknown as Limited;
      const { limit: readLimit } = poll['max-iterations'];
      const fastestBudget = readLimit * FASTEST_ITERATION_MS;
      const slowestBudget = readLimit * SLOWEST_ITERATION_MS;
      const pollTimeout = parseDuration(poll.timeout);
      const enclosing = [
        settingsTimeout(hunt),
        settingsTimeout(worker),
        fanOut.timeout,
        fanOut['branch-timeout'],
        huntCall.timeout,
      ].filter((limit): limit is string => limit !== undefined);

      expect(fastestBudget).toBeGreaterThanOrEqual(19 * 60_000);
      expect(slowestBudget).toBeLessThan(pollTimeout);
      for (const limit of enclosing) {
        expect(parseDuration(limit)).toBeGreaterThan(pollTimeout);
      }
      expect(parseDuration(settingsTimeout(worker))).toBeGreaterThanOrEqual(
        parseDuration(settingsTimeout(hunt))
      );
    });

    // `if_poll_hunt_coordinator` is the guard the step's own `if:` compiles to.
    it('keeps the read, the running check, and the delay inside the loop body', () => {
      expect([...graph.getInnerStepIds('poll_hunt_coordinator')].sort()).toEqual([
        'if_poll_hunt_coordinator',
        'poll_delay',
        'read_hunt_result',
        'wait_if_running',
      ]);
    });
  });

  describe('hunt — attach_impact', () => {
    const attachImpact = stepIn(huntSteps, 'attach_impact');
    const coordinatorOutput = (impactedEntities: unknown) => ({
      steps: {
        read_hunt_result: { output: { data: { result: { impacted_entities: impactedEntities } } } },
      },
    });

    // Over HTTP, not the `investigations.attachImpact` step: impact is owner-only, and the
    // step's in-process request does not resolve to the profile uid find_or_create's HTTP
    // request recorded as the Investigation's owner.
    it("records impact through the internal impact route on the run's Investigation", () => {
      expect(attachImpact?.type).toBe('kibana.request');
      expect(attachImpact?.with?.method).toBe('POST');
      expect(attachImpact?.with?.path).toBe(
        '/s/{{ workflow.spaceId }}/internal/investigations/impact'
      );
      expect(attachImpact?.with?.body).toEqual({
        conversationId: '{{ inputs.investigationConversationId }}',
        entities: '${{ steps.read_hunt_result.output.data.result.impacted_entities }}',
      });
      expect(JSON.stringify(hunt)).not.toContain('investigations.attachImpact');
    });

    it('does not fail the hunt when impact cannot be recorded', () => {
      expect(attachImpact?.['on-failure']).toEqual({ continue: true });
    });

    // The shared step rejects an empty list, and the coordinator only sends one on a confirmed hit.
    it.each([
      ['absent (no confirmed hit)', undefined, false],
      ['empty (hit named no host or user)', [], false],
      ['non-empty', [{ id: 'host:a', name: 'a', type: 'host' }], true],
    ])('runs only when the coordinator sent entities: %s', (_label, entities, expected) => {
      expect(evaluateExpression(attachImpact!.if!, coordinatorOutput(entities))).toBe(expected);
    });

    // The results message reports the impact outcome, so it has to run after the attach.
    it('runs after the SSE attachments and before the results message', () => {
      const names = hunt.steps.map((step) => step.name);
      expect(names.indexOf('attach_impact')).toBeGreaterThan(names.indexOf('attach_sse'));
      expect(names.indexOf('attach_impact')).toBeLessThan(
        names.indexOf('write_hunt_results_message')
      );
    });

    describe('results message impact line', () => {
      const template = String(
        stepIn(huntSteps, 'write_hunt_results_message')?.with?.inputs?.message
      );
      const render = (context: Record<string, unknown>): string =>
        createWorkflowLiquidEngine().parseAndRenderSync(template, {
          execution: { id: 'exec-1' },
          ...context,
        });
      const hitOutput = (impactedEntities: unknown[]) => ({
        narrative: 'Narrative.',
        sse: [{ attachment_id: 'a' }],
        impacted_entities: impactedEntities,
      });
      const twoEntities = [
        { id: 'host:a', name: 'a', type: 'host' },
        { id: 'user:b', name: 'b', type: 'user' },
      ];

      it('counts the entities this run recorded', () => {
        const message = render({
          steps: {
            read_hunt_result: { output: { data: { result: hitOutput(twoEntities) } } },
            attach_impact: { output: { id: 'impact-1', entities: twoEntities } },
          },
        });
        expect(message).toContain('_Recorded impact: 2 host(s) and user(s)._');
      });

      // `kibana.request` failures carry the status only as an `HTTP <status>:` message prefix.
      it.each([
        ['403', "the Worker's identity lacks the Manage investigations privilege."],
        ['404', "the Worker's identity does not own this Investigation, or it no longer exists."],
        ['400', "an Investigation's impact holds at most 100 hosts and users"],
        ['409', 'another writer updated it at the same time.'],
        ['500', 'See hunt execution exec-1.'],
      ])('explains an HTTP %s by its status', (status, expected) => {
        const message = render({
          steps: {
            read_hunt_result: { output: { data: { result: hitOutput(twoEntities) } } },
            attach_impact: {
              error: { type: 'Error', message: `HTTP ${status}: {"message":"internal detail"}` },
            },
          },
        });
        expect(message).toContain('_Could not record impact');
        expect(message).toContain(expected);
        // A raw response body would reach every later agent round as user input.
        expect(message).not.toContain('internal detail');
      });

      it('says why nothing was recorded when the hit named no host or user', () => {
        const message = render({
          steps: { read_hunt_result: { output: { data: { result: hitOutput([]) } } } },
        });
        expect(message).toContain('_No impact recorded: the confirmed hits name no host or user._');
      });

      it('adds no impact line to a run that confirmed nothing', () => {
        const message = render({
          steps: {
            read_hunt_result: { output: { data: { result: { narrative: 'Narrative.' } } } },
          },
        });
        expect(message.trim()).toBe('Narrative.');
      });
    });
  });

  describe('package report benign-close outcome', () => {
    const statusWith = stepIn(packageReportSteps, 'resolve_package_status')?.with as Record<
      string,
      string
    >;
    const summaryWith = stepIn(packageReportSteps, 'resolve_package_summary')?.with as Record<
      string,
      string
    >;
    const liquid = createWorkflowLiquidEngine();
    const render = (template: string, context: Record<string, unknown>) =>
      liquid.parseAndRenderSync(template, context).trim();

    const dismissOutcomeWith = stepIn(packageReportSteps, 'resolve_dismiss_outcome')
      ?.with as Record<string, string>;

    const dismissCase = (dismissStep: Record<string, unknown> | undefined) => {
      const base = {
        inputs: { investigationConversationId: 'conv-1' },
        steps: {
          decide_and_package: { output: { status: 'packaged', dismiss: true, proposals: [] } },
          // A skipped step has no entry at all; a continued failure has an `error` and no `output`.
          ...(dismissStep ? { dismiss_investigation_if_clean: dismissStep } : {}),
        },
      };
      return {
        ...base,
        variables: {
          dispatch_failed_count: 0,
          dismiss_close_failed: evaluateExpression(dismissOutcomeWith.dismiss_close_failed, base),
        },
      };
    };

    it('resolves the dismiss attempt before the status and summary read it', () => {
      const order = packageReport.steps.map((step) => step.name);
      const dismissIdx = order.indexOf('dismiss_investigation_if_clean');

      expect(dismissIdx).toBeGreaterThan(-1);
      expect(dismissIdx).toBeLessThan(order.indexOf('resolve_package_status'));
      expect(dismissIdx).toBeLessThan(order.indexOf('resolve_package_summary'));
    });

    it('reports run_incomplete and an open Investigation when the close patch failed', () => {
      const ctx = dismissCase({ error: { message: 'patch rejected' } });
      const status = render(statusWith.package_status, ctx);
      const reason = render(statusWith.package_reason, ctx);
      const summary = render(summaryWith.package_summary, {
        ...ctx,
        variables: { ...ctx.variables, package_status: status, package_reason: reason },
      });

      expect(ctx.variables.dismiss_close_failed).toBe(true);
      expect(status).toBe('run_incomplete');
      expect(reason).toContain('patch rejected');
      // The Worker journal shows only `reason` on a run_incomplete packaging, so the
      // retry guidance has to live here and not just in the summary.
      expect(reason).toContain('still open');
      expect(reason).toContain('manual run');
      expect(summary).toContain('still open');
      expect(summary).not.toContain('closed this Investigation as benign');
    });

    it('is unchanged when the close succeeded', () => {
      const ctx = dismissCase({ output: {} });
      const status = render(statusWith.package_status, ctx);
      const summary = render(summaryWith.package_summary, {
        ...ctx,
        variables: { ...ctx.variables, package_status: status },
      });

      expect(ctx.variables.dismiss_close_failed).toBe(false);
      expect(status).toBe('success');
      expect(summary).toContain('closed this Investigation as benign');
    });

    it('is unchanged when the dismiss step never ran', () => {
      const ctx = dismissCase(undefined);

      expect(ctx.variables.dismiss_close_failed).toBe(false);
      expect(render(statusWith.package_status, ctx)).toBe('success');
    });
  });

  // A finding is created under an id derived from what it proposes, and a finding a live
  // proposal already covers creates nothing and says where it went.
  describe('caller-chosen proposal ids and convergence', () => {
    const gateTrigger = proposalGate.triggers?.[0]?.inputs;

    it('declares proposalId on the gate and requires it: a payload without one would mint a random id and defeat the dedup', () => {
      expect(Object.keys(gateTrigger?.properties ?? {})).toContain('proposalId');
      expect(gateTrigger?.required).toContain('proposalId');
    });

    it('forwards the id packaging resolved when it dispatches each gate', () => {
      const dispatch = stepIn(
        flatten(stepIn(packageReportSteps, 'start_proposal_gates')?.steps ?? []),
        'dispatch_gate'
      );

      expect(String(dispatch?.with?.inputs?.proposalId)).toContain('foreach.item.proposalId');
    });

    it('hands the id to the create step, which is what makes two racing runs create one proposal', () => {
      const create = stepIn(proposalGateSteps, 'create_and_gate_proposal');

      expect(String(create?.with?.inputs?.proposalId)).toContain('inputs.proposalId');
    });

    it('lets the gate carry on past a lost race instead of aborting it', () => {
      // The loser's create fails with a conflict before any gate is parked, and the requery
      // after it still has to run.
      expect(stepIn(proposalGateSteps, 'create_and_gate_proposal')?.['on-failure']?.continue).toBe(
        true
      );
    });

    describe('a lost race', () => {
      // Two reports that reach one host in one sweep are packaged side by side and can both find
      // the subject free. The service creates one Proposal and refuses the other, whose gate used
      // to carry on in silence.
      const fetchStep = stepIn(proposalGateSteps, 'fetch_existing_proposal');
      const resolveStep = stepIn(proposalGateSteps, 'resolve_lost_race');
      const journalStep = stepIn(proposalGateSteps, 'journal_lost_race');
      const lostRaceWith = resolveStep?.with as Record<string, string>;
      const liquid = createWorkflowLiquidEngine();

      const gate = (overrides: {
        fetched?: Record<string, unknown> | undefined;
        spaceId?: string;
      }) => ({
        inputs: {
          conversationId: 'conv-1',
          title: 'Isolate host A',
        },
        workflow: { spaceId: overrides.spaceId ?? 'default' },
        steps:
          overrides.fetched === undefined
            ? {}
            : { fetch_existing_proposal: { output: overrides.fetched } },
      });

      it('only reads the existing Proposal after the create failed', () => {
        expect(fetchStep?.type).toBe('kibana.request');
        expect(fetchStep?.if).toContain('create_and_gate_proposal.error.message');
        expect(fetchStep?.with?.method).toBe('GET');
        expect(fetchStep?.with?.path).toContain('/internal/proposals/{{ inputs.proposalId }}');
      });

      it('retries that read, since the winner may not be searchable yet, and carries on if it still fails', () => {
        expect(fetchStep?.['on-failure']?.retry?.['max-attempts']).toBeGreaterThan(1);
        expect(fetchStep?.['on-failure']?.continue).toBe(true);
      });

      it('is a lost race only when the Proposal under the id belongs to another conversation', () => {
        const isLost = (fetched: Record<string, unknown> | undefined) =>
          evaluateExpression(lostRaceWith.lost_race, gate({ fetched }));

        expect(isLost({ conversationId: 'conv-other' })).toBe(true);
        // The gate itself failed on this Investigation's own Proposal: not a race.
        expect(isLost({ conversationId: 'conv-1' })).toBe(false);
        // The read was skipped, or failed: nothing true can be said, so nothing is written.
        expect(isLost(undefined)).toBe(false);
        expect(isLost({})).toBe(false);
        expect(isLost({ conversationId: '' })).toBe(false);
      });

      it('says where the finding went, and that this Investigation stays open', () => {
        const note = liquid
          .parseAndRenderSync(
            lostRaceWith.lost_race_note,
            gate({ fetched: { conversationId: 'conv-other' } })
          )
          .trim();

        expect(note).toContain('"Isolate host A"');
        expect(note).toContain('(/app/alertzero?selectedConversationId=conv-other)');
        expect(note).toContain('no second Proposal was created');
        expect(note).toContain('stays open until an analyst closes it');
      });

      it('links the space the Investigation is in', () => {
        const note = liquid.parseAndRenderSync(
          lostRaceWith.lost_race_note,
          gate({ fetched: { conversationId: 'conv-other' }, spaceId: 'sec' })
        );

        expect(note).toContain('(/s/sec/app/alertzero?selectedConversationId=conv-other)');
      });

      it('names the action when the gate was given no title', () => {
        const note = liquid.parseAndRenderSync(lostRaceWith.lost_race_note, {
          ...gate({ fetched: { conversationId: 'conv-other' } }),
          inputs: { conversationId: 'conv-1' },
        });

        expect(note).toContain('"the proposed action"');
      });

      it('writes it on this Investigation through the journal workflow, and never fails the gate over it', () => {
        expect(journalStep?.if).toContain('variables.lost_race == true');
        expect(journalStep?.with?.['workflow-id']).toBe(ALERTZERO_JOURNAL_NOTE_WORKFLOW.id);
        expect(journalStep?.with?.['run-as-mode']).toBe('inherit');
        expect(String(journalStep?.with?.inputs?.conversation_id)).toContain(
          'inputs.investigationConversationId'
        );
        expect(String(journalStep?.with?.inputs?.message)).toContain('variables.lost_race_note');
        expect(journalStep?.['on-failure']?.continue).toBe(true);
      });

      it('happens after the create and before the settlement requery that closes the Investigation', () => {
        const order = proposalGate.steps.map((step) => step.name);

        expect(order.indexOf('fetch_existing_proposal')).toBeGreaterThan(
          order.indexOf('create_and_gate_proposal')
        );
        expect(order.indexOf('journal_lost_race')).toBeGreaterThan(
          order.indexOf('fetch_existing_proposal')
        );
        expect(order.indexOf('journal_lost_race')).toBeLessThan(order.indexOf('requery_created'));
      });
    });

    describe('a Proposal the gate could not create', () => {
      // A create that fails with no Proposal under the id is neither a lost race nor a failure
      // after creation. It used to end the gate COMPLETED while the hunt-once stamp was already
      // written, so the finding was in no queue and nothing said so.
      const ownStep = stepIn(proposalGateSteps, 'resolve_own_proposal');
      const outcomeStep = stepIn(proposalGateSteps, 'resolve_create_outcome');
      const journalStep = stepIn(proposalGateSteps, 'journal_create_failure');
      const failStep = stepIn(proposalGateSteps, 'fail_on_create_failure');
      const ownWith = ownStep?.with as Record<string, string>;
      const outcomeWith = outcomeStep?.with as Record<string, string>;
      const liquid = createWorkflowLiquidEngine();

      const withCreateError = (message: string | undefined) => ({
        inputs: { conversationId: 'conv-1', title: 'Isolate host A', reportId: 'report-1' },
        steps: {
          create_and_gate_proposal:
            message === undefined ? { output: { status: 'approved' } } : { error: { message } },
        },
      });

      it('knows a Proposal under the id belongs to this conversation', () => {
        const own = (fetched: Record<string, unknown> | undefined) =>
          evaluateExpression(ownWith.own_proposal_exists, {
            ...withCreateError('boom'),
            steps: {
              ...withCreateError('boom').steps,
              ...(fetched === undefined ? {} : { fetch_existing_proposal: { output: fetched } }),
            },
          });

        expect(own({ conversationId: 'conv-1' })).toBe(true);
        expect(own({ conversationId: 'conv-other' })).toBe(false);
        expect(own(undefined)).toBe(false);
      });

      it('reads an already-exists refusal as a conflict, and nothing else', () => {
        const conflict = (message: string | undefined) =>
          evaluateExpression(ownWith.create_conflict, withCreateError(message));

        expect(conflict('Proposal [x] already exists')).toBe(true);
        expect(conflict('boom')).toBe(false);
        expect(conflict(undefined)).toBe(false);
      });

      describe('create_failed', () => {
        const failed = (
          message: string | undefined,
          variables: Record<string, boolean> | undefined
        ) =>
          evaluateExpression(outcomeWith.create_failed, {
            ...withCreateError(message),
            variables: variables ?? {},
          });
        const none = { lost_race: false, own_proposal_exists: false, create_conflict: false };

        it('is true for a create that failed with no Proposal under the id', () => {
          expect(failed('boom', none)).toBe(true);
        });

        it('is false for a lost race', () => {
          expect(failed('boom', { ...none, lost_race: true })).toBe(false);
        });

        it('is false when this conversation already has its Proposal, so a later failure stays as it was', () => {
          expect(failed('boom', { ...none, own_proposal_exists: true })).toBe(false);
        });

        it('is false for a conflict even when the lookup could not see the winner yet', () => {
          expect(failed('Proposal [x] already exists', { ...none, create_conflict: true })).toBe(
            false
          );
        });

        it('is false when the create did not fail', () => {
          expect(failed(undefined, none)).toBe(false);
        });

        it('reports when the flags are unset, which is the safe default', () => {
          expect(failed('boom', undefined)).toBe(true);
        });
      });

      describe('the journal note', () => {
        const render = (context: Record<string, unknown>) =>
          liquid.parseAndRenderSync(outcomeWith.create_failure_note, context).trim();

        it('names the action, the error and the report a manual run must target', () => {
          const note = render(withCreateError('boom'));

          expect(note).toContain('"Isolate host A"');
          expect(note).toContain('boom');
          expect(note).toContain('not in the Proposal queue');
          expect(note).toContain('`report-1`');
          expect(note).toContain('stays open');
        });

        it('names the action when the gate was given no title', () => {
          const context = withCreateError('boom');

          expect(
            render({ ...context, inputs: { conversationId: 'conv-1', reportId: 'report-1' } })
          ).toContain('"the proposed action"');
        });

        it("points at this Investigation's report when packaging sent no reportId", () => {
          const context = withCreateError('boom');
          const note = render({
            ...context,
            inputs: { conversationId: 'conv-1', title: 'Isolate host A' },
          });

          expect(note).toContain("this Investigation's report");
          expect(note).not.toContain('targeting report `');
        });

        it('keeps the note under the journal message bound when the create error is long', () => {
          const note = render(withCreateError('x'.repeat(5000)));

          expect(note.length).toBeLessThan(8000);
          expect(note).toContain('xxx');
          expect(note).not.toContain('x'.repeat(2001));
        });
      });

      it('writes the note on this Investigation through the journal workflow, and never fails the gate over it', () => {
        expect(journalStep?.if).toContain('variables.create_failed == true');
        expect(journalStep?.with?.['workflow-id']).toBe(ALERTZERO_JOURNAL_NOTE_WORKFLOW.id);
        expect(journalStep?.with?.['run-as-mode']).toBe('inherit');
        expect(String(journalStep?.with?.inputs?.author_name)).toContain('consts.author_name');
        expect(String(journalStep?.with?.inputs?.conversation_id)).toContain(
          'inputs.investigationConversationId'
        );
        expect(String(journalStep?.with?.inputs?.message)).toContain(
          'variables.create_failure_note'
        );
        expect(journalStep?.['on-failure']?.continue).toBe(true);
      });

      it('ends the run failed with the create error, and only when the create failed', () => {
        expect(failStep?.type).toBe('workflow.fail');
        expect(failStep?.if).toContain('variables.create_failed == true');
        expect(String((failStep?.with as { message?: string } | undefined)?.message)).toContain(
          'steps.create_and_gate_proposal.error.message'
        );
      });

      it('journals before the settlement requery, and fails after the cleanup, just before emit_result', () => {
        const order = proposalGate.steps.map((step) => step.name);

        expect(order.indexOf('resolve_own_proposal')).toBeGreaterThan(
          order.indexOf('journal_lost_race')
        );
        expect(order.indexOf('resolve_create_outcome')).toBeGreaterThan(
          order.indexOf('resolve_own_proposal')
        );
        expect(order.indexOf('journal_create_failure')).toBeGreaterThan(
          order.indexOf('resolve_create_outcome')
        );
        expect(order.indexOf('journal_create_failure')).toBeLessThan(
          order.indexOf('resolve_gate_wrapper_output')
        );
        expect(order.indexOf('fail_on_create_failure')).toBeGreaterThan(
          order.indexOf('report_investigation_closed_settled')
        );
        expect(order.indexOf('fail_on_create_failure')).toBe(order.indexOf('emit_result') - 1);
        expect(order[order.length - 1]).toBe('emit_result');
        expect((stepIn(proposalGateSteps, 'emit_result') as { status?: string }).status).toBe(
          'completed'
        );
      });

      it('takes a reportId from packaging without requiring it', () => {
        expect(Object.keys(gateTrigger?.properties ?? {})).toContain('reportId');
        expect(gateTrigger?.required).not.toContain('reportId');

        const dispatch = stepIn(
          flatten(stepIn(packageReportSteps, 'start_proposal_gates')?.steps ?? []),
          'dispatch_gate'
        );

        expect(String(dispatch?.with?.inputs?.reportId)).toContain('inputs.reportId');
      });
    });

    describe('the convergence notes', () => {
      const notes = stepIn(packageReportSteps, 'write_convergence_notes') as
        | (YamlStep & { foreach?: string; mode?: string; if?: string })
        | undefined;
      const noteCall = stepIn(flatten(notes?.steps ?? []), 'write_convergence_note');

      it('runs one note per converged finding, and only when packaging ran and converged any', () => {
        expect(notes?.foreach).toContain('decide_and_package.output.converged');
        expect(notes?.if).toContain("status == 'packaged'");
        expect(notes?.if).toContain('converged != empty');
      });

      it('lets one failed note settle without aborting the others', () => {
        expect(notes?.mode).toBe('settled');
      });

      it('writes the line packaging composed, on this Investigation, through the journal workflow', () => {
        expect(noteCall?.with?.['workflow-id']).toBe(ALERTZERO_JOURNAL_NOTE_WORKFLOW.id);
        expect(noteCall?.with?.['run-as-mode']).toBe('inherit');
        expect(String(noteCall?.with?.inputs?.conversation_id)).toContain(
          'inputs.investigationConversationId'
        );
        expect(String(noteCall?.with?.inputs?.message)).toContain('foreach.item.note');
      });
    });

    describe('the run summary', () => {
      const summaryWith = stepIn(packageReportSteps, 'resolve_package_summary')?.with as Record<
        string,
        string
      >;
      const liquid = createWorkflowLiquidEngine();
      const render = (output: Record<string, unknown>) =>
        liquid
          .parseAndRenderSync(summaryWith.package_summary, {
            steps: {
              decide_and_package: {
                output: {
                  status: 'packaged',
                  dismiss: false,
                  dismissHold: 'none',
                  mintSuppression: 'none',
                  proposals: [],
                  converged: [],
                  alreadyOpenCount: 0,
                  proposalBullets: [],
                  omittedProposalCount: 0,
                  coverage: { written: [], skipped: [] },
                  ...output,
                },
              },
            },
            variables: { package_status: 'success', dispatch_failed_count: 0 },
          })
          .trim();
      const converged = (count: number) =>
        Array.from({ length: count }, (_, i) => ({ proposalId: `p-${i}`, note: 'n' }));

      it('says every proposal already exists when every finding converged, instead of claiming any were prepared', () => {
        const text = render({ converged: converged(2) });

        expect(text).toContain(
          'every proposal it would have raised already exists, so none was created: 2 were raised by another Investigation (the journal says where).'
        );
        expect(text).not.toContain('Packaging prepared');
      });

      it('uses the singular for one', () => {
        expect(render({ converged: converged(1) })).toContain(
          'none was created: 1 was raised by another Investigation'
        );
      });

      // A rerun landing on its own pending or executing proposal creates nothing and closes
      // nothing. Without its own branch this fell through to "prepared 0 proposals ... launched an
      // approval gate for each".
      it('says the findings are already open on this Investigation when a rerun finds its own', () => {
        const text = render({ alreadyOpenCount: 2 });

        expect(text).toContain(
          'every proposal it would have raised already exists, so none was created: 2 are already open on this Investigation.'
        );
        expect(text).not.toContain('Packaging prepared');
        expect(text).not.toContain('raised by another Investigation');
      });

      it('uses the singular for one of its own', () => {
        expect(render({ alreadyOpenCount: 1 })).toContain(
          'none was created: 1 is already open on this Investigation.'
        );
      });

      it('names both when some converged elsewhere and some are already open here', () => {
        expect(render({ converged: converged(1), alreadyOpenCount: 2 })).toContain(
          'none was created: 1 was raised by another Investigation (the journal says where) and 2 are already open on this Investigation.'
        );
      });

      it('keeps the coverage clause after either', () => {
        expect(
          render({ alreadyOpenCount: 1, coverage: { written: [{ kiId: 'k' }], skipped: [] } })
        ).toContain('already open on this Investigation; also recorded 1 coverage knowledge item');
      });

      it('counts converged findings beside the ones it prepared', () => {
        const text = render({
          proposals: [{ proposalId: 'p-new' }],
          proposalBullets: ['- Isolate host B'],
          converged: converged(1),
        });

        expect(text).toContain('Packaging prepared 1 proposal');
        expect(text).toContain('1 more finding already has a Proposal, so none was created for it');
      });

      it('counts findings already open here beside the ones it prepared', () => {
        const text = render({
          proposals: [{ proposalId: 'p-new' }],
          proposalBullets: ['- Isolate host B'],
          alreadyOpenCount: 2,
        });

        expect(text).toContain('Packaging prepared 1 proposal');
        expect(text).toContain(
          '2 more findings already have a Proposal, so none was created for them'
        );
      });

      it('is unchanged when nothing converged', () => {
        const text = render({ proposals: [{ proposalId: 'p-new' }], proposalBullets: ['- x'] });

        expect(text).toContain('Packaging prepared 1 proposal');
        expect(text).not.toContain('already');
      });

      it('no longer mentions an Investigation-wide existing-proposals guard anywhere', () => {
        expect(summaryWith.package_summary).not.toContain('existing_proposals');
        expect(summaryWith.package_summary).not.toContain(
          'already has a Proposal from an earlier run'
        );
      });
    });
  });
});

describe('Hunt Watch worker: a retired_incomplete hunt', () => {
  const liquid = createWorkflowLiquidEngine();
  const packageInputs = () => stepIn(workerSteps, 'package_report')?.with?.inputs ?? {};
  const outcomeWith = () =>
    stepIn(workerSteps, 'resolve_run_outcome')?.with as Record<string, string>;
  const conclusion = (context: Record<string, unknown>): string => {
    const message = (
      stepIn(workerSteps, 'write_run_conclusion')?.with?.inputs as Record<string, string>
    ).message;
    return liquid
      .parseAndRenderSync(message, {
        foreach: { item: 'rpt-1' },
        execution: { id: 'exec-1', url: 'https://kibana/exec-1' },
        ...context,
      })
      .trim();
  };
  interface RetiredOverrides {
    hunt?: Record<string, unknown>;
    packaged?: Record<string, unknown>;
    outcome?: string;
  }
  const retiredContext = (
    huntStatus: string,
    coverageGaps: unknown[] = [],
    {
      hunt: huntOverrides = {},
      packaged = { status: 'success', summary: 'Closed this Investigation as benign.' },
      outcome = 'completed',
    }: RetiredOverrides = {}
  ) => ({
    steps: {
      resolve_run_outcome: { output: { outcome } },
      hunt: {
        output: {
          status: huntStatus,
          headline: 'No confirmed hits',
          reason: 'The hunt left a gap a later run could not close.',
          coverage_gaps: coverageGaps,
          ...huntOverrides,
        },
      },
      package_report: { output: packaged },
    },
  });

  it('keeps the hunt reason in the note when packaging did not complete on a retired run', () => {
    const base = retiredContext('retired_incomplete');
    const message = conclusion({
      steps: {
        ...base.steps,
        resolve_run_outcome: { output: { outcome: 'partial' } },
        package_report: { output: { status: 'run_incomplete', reason: 'No current-run SSE' } },
      },
    });

    expect(message).toContain('### Hunt Watch run partial: packaging did not complete');
    expect(message).toContain(
      '**Hunt:** No confirmed hits. The hunt left a gap a later run could not close.'
    );
    expect(message).toContain(
      '- **What this means:** packaging stopped early, so some or all proposals from this run may be missing. The hunt evidence was recorded,'
    );
  });

  it('adds no hunt reason to that note when the hunt itself was not retired', () => {
    const base = retiredContext('success');
    const message = conclusion({
      steps: {
        ...base.steps,
        resolve_run_outcome: { output: { outcome: 'partial' } },
        package_report: { output: { status: 'run_incomplete', reason: 'No current-run SSE' } },
      },
    });

    expect(message).toContain('**Hunt:** No confirmed hits.\n');
    expect(message).not.toContain('The hunt left a gap');
  });

  it('forwards the hunt coverage gaps to packaging, and an empty list when there are none', () => {
    const gap = { reason: 'unknown_technique_id', detail: 'T9999', technique_id: 'T9999' };
    expect(
      evaluateExpression(packageInputs().coverageGaps as string, {
        steps: { hunt: { output: { coverage_gaps: [gap] } } },
      })
    ).toEqual([gap]);
    expect(
      evaluateExpression(packageInputs().coverageGaps as string, {
        steps: { hunt: { output: {} } },
      })
    ).toEqual([]);
  });

  it.each([
    ['packaged it', 'success', 'completed'],
    ['could not package it', 'run_incomplete', 'partial'],
  ])('counts the branch by what packaging did when it %s', (_name, packageStatus, expected) => {
    expect(
      liquid
        .parseAndRenderSync(outcomeWith().outcome, {
          steps: {
            hunt: { output: { status: 'retired_incomplete' } },
            package_report: { output: { status: packageStatus } },
          },
        })
        .trim()
    ).toBe(expected);
  });

  it('closes with a heading that says the report retired without a full search', () => {
    const message = conclusion(retiredContext('retired_incomplete'));
    expect(message).toContain(
      '### Hunt Watch run completed: the report is retired without a full search'
    );
    expect(message).toContain('no confirmed hits, but part of the report could not be searched');
    expect(message).toContain('The report will not be swept again on its own');
    expect(message).toContain('Closed this Investigation as benign.');
    expect(message).not.toContain('did not finish');
  });

  it('names a confirmed hit when the retired run packaged one', () => {
    const message = conclusion({
      steps: {
        ...retiredContext('retired_incomplete').steps,
        hunt: {
          output: {
            ...retiredContext('retired_incomplete').steps.hunt.output,
            hit: true,
            headline: 'Confirmed hit',
          },
        },
      },
    });
    expect(message).toContain(
      'confirmed hit(s) were packaged, but part of the report could not be searched'
    );
    expect(message).not.toContain('no confirmed hits, but');
  });

  // Whether the Investigation summary names the gaps depends on packaging having closed it, which
  // only the packaging summary knows (a held or failed close still returns `packaged`).
  it('leaves the claim about naming the gaps to the packaging summary', () => {
    const gaps = [{ reason: 'input_truncated', detail: 'x' }];
    for (const message of [
      conclusion(retiredContext('retired_incomplete', gaps)),
      conclusion(retiredContext('retired_incomplete')),
    ]) {
      expect(message).not.toContain('names what was not searched');
      expect(message).toContain('The report will not be swept again on its own');
    }
  });

  it('never claims coverage items were recorded, which the Worker cannot see', () => {
    expect(conclusion(retiredContext('retired_incomplete'))).not.toContain(
      'coverage knowledge item'
    );
  });

  describe('when nothing reached the environment', () => {
    const nothingSearched = {
      reason: 'nothing_searched',
      detail: 'IOC Hunt mapped no searchable term and Behavior Hunt executed no query.',
    };

    it('closes with a short message that is not a clean result and says how to replay', () => {
      const context = retiredContext('retired_incomplete', [nothingSearched]);
      context.steps.package_report.output.summary =
        'No confirmed hits, so packaging closed this Investigation as other rather than benign, because no search ran and the report is retired without one.';

      expect(conclusion(context)).toBe(
        [
          '### Hunt Watch run completed: nothing was searched',
          '- **Report:** `rpt-1`',
          '- **Packaging:** No confirmed hits, so packaging closed this Investigation as other rather than benign, because no search ran and the report is retired without one.',
          '- **What this means:** no search ran, so this says nothing about whether the environment is clean. The report will not be swept again on its own; a manual run targeting this report replays it.',
          '- **Run:** `exec-1` ([full per-stage detail](https://kibana/exec-1))',
        ].join('\n')
      );
    });

    it('keeps the packaging note that says why the Investigation stayed open', () => {
      const context = retiredContext('retired_incomplete', [nothingSearched]);
      context.steps.package_report.output.summary =
        'No confirmed hits this run, but the Investigation still has a Proposal from an earlier run, so packaging left it open.';

      expect(conclusion(context)).toContain(
        '- **Packaging:** No confirmed hits this run, but the Investigation still has a Proposal from an earlier run, so packaging left it open.'
      );
    });

    it('stays short when other gaps are recorded beside it', () => {
      const message = conclusion(
        retiredContext('retired_incomplete', [
          { reason: 'input_truncated', detail: 'x' },
          nothingSearched,
        ])
      );

      expect(message).toContain('### Hunt Watch run completed: nothing was searched');
      expect(message).not.toContain('**Hunt:**');
    });

    it('keeps the long form when some search ran and a gap remained', () => {
      const message = conclusion(
        retiredContext('retired_incomplete', [{ reason: 'input_truncated', detail: 'x' }])
      );

      expect(message).toContain(
        '### Hunt Watch run completed: the report is retired without a full search'
      );
      expect(message).toContain('**Packaging:**');
    });

    it('keeps the long form for a hunt that was not retired', () => {
      const message = conclusion(retiredContext('success', [nothingSearched]));

      expect(message).toContain('### Hunt Watch run completed\n');
      expect(message).not.toContain('nothing was searched');
    });
  });

  describe('when every gap is a match nothing ties to the report', () => {
    const unlinked = [
      { reason: 'unlinked_to_report', detail: 'matched 2 rows', technique_id: 'T1543.002' },
      { reason: 'unlinked_to_report', detail: 'matched 1 row', technique_id: 'T1098.004' },
    ];
    const truncated = { reason: 'input_truncated', detail: 'x' };
    const HIT = { hit: true, headline: 'Confirmed hit' };
    const PACKAGING =
      'No confirmed hits this run, but 2 matches that nothing ties to the report need review. Packaging prepared 1 proposal for analyst review and launched an approval gate for each.';
    const flagged = { status: 'success', summary: PACKAGING, unconfirmed_matches: 2 };
    const conclude = (
      overrides: RetiredOverrides,
      gaps: unknown[] = unlinked,
      huntStatus = 'retired_incomplete'
    ) => conclusion(retiredContext(huntStatus, gaps, overrides));

    it('says the matches could not be tied to the report, not that a search was left undone', () => {
      expect(conclude({})).toBe(
        [
          '### Hunt Watch run completed: some matches could not be tied to the report',
          '- **Report:** `rpt-1`',
          '- **Hunt:** No confirmed hits.',
          '- **Packaging:** Closed this Investigation as benign.',
          '- **What this means:** no confirmed hits. Every search ran, but some queries matched events that nothing ties to this report, so they are not counted as a hit and this run does not say whether they are benign. The report will not be swept again on its own; a manual run targeting this report replays it.',
          '- **Run:** `exec-1` ([full per-stage detail](https://kibana/exec-1))',
        ].join('\n')
      );
    });

    it('says nothing of unlinked matches when a confirmed hit packaged and none were flagged for review', () => {
      const message = conclude({ hunt: HIT });

      expect(message).toContain('### Hunt Watch run completed\n');
      expect(message).not.toContain('could not be tied');
      expect(message).not.toContain('nothing ties');
      expect(message).not.toContain('could not be searched');
    });

    it('keeps the unlinked wording for a confirmed hit when packaging flagged matches for review', () => {
      const packaged = { status: 'success', summary: 'Packaged.', unconfirmed_matches: 1 };

      expect(conclude({ hunt: HIT, packaged })).toContain(
        '### Hunt Watch run completed: some matches could not be tied'
      );
    });

    it('keeps the retired wording when another gap is a search that did not run', () => {
      const message = conclude({}, [...unlinked, truncated]);

      expect(message).toContain(
        '### Hunt Watch run completed: the report is retired without a full search'
      );
      expect(message).toContain(
        'part of the report could not be searched. Some queries also matched events that nothing ties to this report, so they are not counted as a hit.'
      );
    });

    describe('when packaging flagged the matches for review', () => {
      it('says they were flagged for review and the Investigation stays open, when they are the only gaps', () => {
        expect(conclude({ packaged: flagged })).toBe(
          [
            '### Hunt Watch run completed: some matches could not be tied to the report',
            '- **Report:** `rpt-1`',
            '- **Hunt:** No confirmed hits.',
            `- **Packaging:** ${PACKAGING}`,
            '- **What this means:** no confirmed hits. Every search ran, but some queries matched events that nothing ties to this report, so they are not counted as a hit. They were flagged for review, and the Investigation stays open with an Analyst recommendation that lists them. The report will not be swept again on its own; a manual run targeting this report replays it.',
            '- **Run:** `exec-1` ([full per-stage detail](https://kibana/exec-1))',
          ].join('\n')
        );
      });

      it('names a confirmed hit beside them in the same branch', () => {
        const message = conclude({ hunt: HIT, packaged: flagged });

        expect(message).toContain(
          '### Hunt Watch run completed: some matches could not be tied to the report\n'
        );
        expect(message).toContain(
          '- **What this means:** confirmed hit(s) were packaged. Every search ran, but some queries matched events that nothing ties to this report, so they are not counted as a hit. They were flagged for review, and the Investigation stays open with an Analyst recommendation that lists them.'
        );
      });

      it('says they were flagged for review beside a search that did not run', () => {
        const message = conclude({ packaged: flagged }, [...unlinked, truncated]);

        expect(message).toContain(
          '### Hunt Watch run completed: the report is retired without a full search\n'
        );
        expect(message).toContain(
          '- **What this means:** no confirmed hits, but part of the report could not be searched. Some queries also matched events that nothing ties to this report, so they are not counted as a hit. They were flagged for review, and the Investigation stays open with an Analyst recommendation that lists them. The report will not be swept again on its own; a manual run targeting this report replays it.\n'
        );
      });

      it.each([
        ['no confirmed hit', {}],
        ['a confirmed hit', HIT],
      ])(
        'never says the run does not say whether they are benign, with %s',
        (_name, huntOverrides) => {
          expect(conclude({ hunt: huntOverrides, packaged: flagged })).not.toContain('benign');
        }
      );
    });

    it('keeps the message of a run that will be retried as it is, matches included', () => {
      const packaged = {
        status: 'success',
        summary: 'Prepared 1 proposal.',
        unconfirmed_matches: 0,
      };

      expect(conclude({ outcome: 'partial', packaged }, unlinked, 'partial')).toBe(
        [
          '### Hunt Watch run partial: the hunt could not cover everything it was asked to',
          '- **Report:** `rpt-1`',
          '- **Hunt:** No confirmed hits. The hunt left a gap a later run could not close.',
          '- **Packaging:** Prepared 1 proposal.',
          '- **What this means:** the findings above are real, but part of the search did not run. Whether this report gets hunted again is stated in the hunt reason above. The Investigation closes once every proposal from this run has been decided; a later sweep reopens it if it finds more.',
          '- **Run:** `exec-1` ([full per-stage detail](https://kibana/exec-1))',
        ].join('\n')
      );
    });

    it('does not call the report unsearched when packaging did not complete', () => {
      const packaged = { status: 'run_incomplete', reason: 'No current-run SSE' };
      const message = conclude({ outcome: 'partial', packaged });

      expect(message).toContain(
        '- **Hunt:** No confirmed hits. Some matches could not be tied to the report, so the report is retired.'
      );
      expect(message).not.toContain('a gap a later run could not close');
    });
  });

  it('keeps the generic completed heading for a successful hunt', () => {
    const message = conclusion(retiredContext('success'));
    expect(message).toContain('### Hunt Watch run completed\n');
    expect(message).not.toContain('retired without a full search');
  });

  describe('when the hunt did not finish', () => {
    const unfinishedGap = {
      reason: 'hunt_unfinished',
      detail: 'The hunt did not finish, so no result was recorded.',
    };
    const RETIRED_REASON =
      'This report is retired as incomplete: 3 attempts in a row ended unfinished or incomplete, so no later sweep selects it, and a manual run targeting it replays it.';
    const COUNTED_REASON =
      'This attempt did not finish and counts toward retiring the report: it stays eligible for a later sweep and is retired as incomplete after 3 attempts in a row end unfinished or incomplete.';
    const huntOutput = (status: string, reason: string, coverageGaps: unknown[]) => ({
      status,
      headline: 'hunt did not finish',
      reason,
      coverage_gaps: coverageGaps,
    });

    it('says the outcome is unknown, not that nothing was found, when the report retires', () => {
      const message = conclusion({
        steps: {
          ...retiredContext('retired_incomplete').steps,
          hunt: { output: huntOutput('retired_incomplete', RETIRED_REASON, [unfinishedGap]) },
        },
      });

      expect(message).toContain(
        '### Hunt Watch run did not finish the hunt: the report is retired without a finished hunt\n'
      );
      expect(message).not.toContain('run completed');
      expect(message).toContain(
        '- **What this means:** the hunt did not finish, so no result was recorded and it is unknown whether the environment has a hit. The report will not be swept again on its own; a manual run targeting this report replays it.'
      );
      expect(message).not.toContain('no confirmed hits');
      expect(message).not.toContain('part of the report could not be searched');
    });

    it('says only the attempt was recorded when packaging did not complete on a retired run', () => {
      const message = conclusion({
        steps: {
          resolve_run_outcome: { output: { outcome: 'partial' } },
          hunt: { output: huntOutput('retired_incomplete', RETIRED_REASON, [unfinishedGap]) },
          package_report: { output: { status: 'run_incomplete', reason: 'patch rejected' } },
        },
      });

      expect(message).toContain('### Hunt Watch run partial: packaging did not complete');
      expect(message).toContain(
        '- **What this means:** packaging stopped early. The hunt did not finish, so only the attempt was recorded and this run could not raise any proposals. The report is retired, so it will not be re-hunted automatically; the Investigation stays open for a manual rerun or review.'
      );
      expect(message).not.toContain('The hunt evidence was recorded');
      expect(message).not.toContain('may be missing');
    });

    it('says a counted attempt recorded no result, without denying the attempt was recorded', () => {
      const message = conclusion({
        steps: {
          resolve_run_outcome: { output: { outcome: 'failed' } },
          hunt: { output: huntOutput('failed', COUNTED_REASON, [unfinishedGap]) },
        },
      });

      expect(message).toBe(
        [
          '### Hunt Watch run failed: the hunt did not complete',
          '- **Report:** `rpt-1`',
          `- **Hunt:** did not complete. ${COUNTED_REASON}`,
          '- **What this means:** no hunt result was recorded, so it is unknown whether the environment has a hit. The Hunt line above says what this attempt did to the report.',
          '- **Run:** `exec-1` ([full per-stage detail](https://kibana/exec-1))',
        ].join('\n')
      );
    });

    it('leaves what happened to a settled report to the Hunt line, with no claim it stays eligible', () => {
      const UNCHANGED_REASON =
        'This attempt did not finish and nothing was recorded: the report was already settled by an earlier run, so it is unchanged. No later sweep selects it, and a manual run targeting it replays it.';
      const message = conclusion({
        steps: {
          resolve_run_outcome: { output: { outcome: 'failed' } },
          hunt: { output: huntOutput('failed', UNCHANGED_REASON, [unfinishedGap]) },
        },
      });

      expect(message).toContain(`- **Hunt:** did not complete. ${UNCHANGED_REASON}\n`);
      expect(message).not.toContain('eligible');
      expect(message).not.toContain('counts toward');
    });

    describe('on a report that keeps a hit an earlier run recorded', () => {
      const keptHitConclusion = (outcome: string, status: string): string =>
        conclusion({
          steps: {
            ...retiredContext('retired_incomplete').steps,
            resolve_run_outcome: { output: { outcome } },
            hunt: {
              output: {
                ...huntOutput(status, 'reason.', [unfinishedGap]),
                hit: true,
              },
            },
          },
        });

      it.each([
        [
          'retiring',
          keptHitConclusion('completed', 'retired_incomplete'),
          '- **What this means:** the hunt did not finish, so this attempt recorded no new result, and the report keeps the confirmed hit an earlier run recorded. The report will not be swept again on its own; a manual run targeting this report replays it.',
        ],
        [
          'not retiring',
          keptHitConclusion('failed', 'failed'),
          '- **What this means:** this attempt recorded no new result, and the report keeps the confirmed hit an earlier run recorded. The Hunt line above says what this attempt did to the report.',
        ],
      ])('says the report keeps the hit when %s', (_name, message, line) => {
        expect(message).toContain(`${line}\n`);
        expect(message).not.toContain('unknown whether');
      });
    });

    it('keeps the plain failure note, with no retry bound, for a hunt that never started', () => {
      const message = conclusion({
        steps: {
          resolve_run_outcome: { output: { outcome: 'failed' } },
          hunt: {
            output: {
              status: 'failed',
              headline: 'hunt did not run',
              reason: 'HTTP 500',
              coverage_gaps: [],
            },
          },
        },
      });

      expect(message).toContain(
        '- **What this means:** no findings or hunt evidence were recorded, so the report stays eligible for the next scheduled sweep or a manual rerun.'
      );
      expect(message).not.toContain('retir');
    });
  });
});

describe('Hunt Watch packaging summary for a settled no-hit run', () => {
  const template = (
    stepIn(packageReportSteps, 'resolve_package_summary')?.with as Record<string, string>
  ).package_summary;
  const summary = (huntStatus: string, coverageGaps?: unknown[], status = 'packaged') =>
    createWorkflowLiquidEngine()
      .parseAndRenderSync(template, {
        inputs: { huntStatus, ...(coverageGaps ? { coverageGaps } : {}) },
        steps: {
          decide_and_package: {
            output: {
              status,
              dismiss: true,
              converged: [],
              proposals: [],
              coverage: { written: [1, 2, 3], skipped: [] },
            },
          },
        },
        variables: { package_status: status === 'packaged' ? 'success' : 'run_incomplete' },
      })
      .trim();

  it('says the Investigation summary names what was not searched when the gaps arrived', () => {
    expect(summary('retired_incomplete', [{ reason: 'input_truncated', detail: 'x' }])).toBe(
      'No confirmed hits, so packaging closed this Investigation as other rather than benign, because part of the report could not be searched and the report is retired without a full search; the Investigation summary names what was not searched; recorded 3 coverage knowledge items for Detection Watch.'
    );
  });

  it('makes no claim about naming the gaps when none arrived (an older Worker)', () => {
    expect(summary('retired_incomplete')).toBe(
      'No confirmed hits, so packaging closed this Investigation as other rather than benign, because part of the report could not be searched and the report is retired without a full search; recorded 3 coverage knowledge items for Detection Watch.'
    );
  });

  it('says no search ran, not that part of the report could not be searched, when nothing was searched', () => {
    const text = summary('retired_incomplete', [
      { reason: 'nothing_searched', detail: 'nothing reached the environment' },
    ]);
    expect(text).toBe(
      'No confirmed hits, so packaging closed this Investigation as other rather than benign, because no search ran and the report is retired without one; recorded 3 coverage knowledge items for Detection Watch.'
    );
    expect(text).not.toContain('names what was not searched');
  });

  it('says the matches could not be tied to the report when every gap is one', () => {
    const unlinked = { reason: 'unlinked_to_report', detail: 'x', technique_id: 'T1543.002' };
    expect(summary('retired_incomplete', [unlinked])).toBe(
      'No confirmed hits, so packaging closed this Investigation as other rather than benign, because some queries matched events that could not be tied to the report; the Investigation summary names them; recorded 3 coverage knowledge items for Detection Watch.'
    );
    expect(
      summary('retired_incomplete', [unlinked, { reason: 'input_truncated', detail: 'x' }])
    ).toBe(
      'No confirmed hits, so packaging closed this Investigation as other rather than benign, because part of the report could not be searched, some queries matched events that could not be tied to the report, and the report is retired without a full search; the Investigation summary names both; recorded 3 coverage knowledge items for Detection Watch.'
    );
  });

  it('says the outcome is unknown, not that there were no hits, when the hunt did not finish', () => {
    const text = summary('retired_incomplete', [
      { reason: 'hunt_unfinished', detail: 'no result was recorded' },
    ]);
    expect(text).toBe(
      'The hunt did not finish, so it is unknown whether the environment has a hit. Packaging closed this Investigation as other rather than benign, because the report is retired without a finished hunt; recorded 3 coverage knowledge items for Detection Watch.'
    );
    expect(text).not.toContain('No confirmed hits');
  });

  it('keeps the clean wording for a successful run', () => {
    expect(summary('success')).toBe(
      'No confirmed hits, so packaging closed this Investigation as benign and recorded 3 coverage knowledge items for Detection Watch.'
    );
  });
});

describe('Hunt Watch packaging for a run whose matches need review', () => {
  const template = (
    stepIn(packageReportSteps, 'resolve_package_summary')?.with as Record<string, string>
  ).package_summary;
  const REVIEW_BULLET = '- **Review Behavior Hunt matches**: recommendation only';
  const summary = ({
    hasConfirmedHit,
    proposalBullets,
    unconfirmedMatches,
  }: {
    hasConfirmedHit: boolean;
    proposalBullets: string[];
    unconfirmedMatches?: number;
  }) =>
    createWorkflowLiquidEngine()
      .parseAndRenderSync(template, {
        inputs: {
          huntStatus: 'retired_incomplete',
          hasConfirmedHit,
          coverageGaps: [{ reason: 'unlinked_to_report', detail: 'x', technique_id: 'T1543.002' }],
        },
        steps: {
          decide_and_package: {
            output: {
              status: 'packaged',
              dismiss: false,
              dismissHold: 'none',
              mintSuppression: 'none',
              converged: [],
              alreadyOpenCount: 0,
              proposals: proposalBullets.map((_, index) => ({ proposalId: `p-${index}` })),
              proposalBullets,
              omittedProposalCount: 0,
              coverage: { written: [1, 2, 3], skipped: [] },
              ...(unconfirmedMatches !== undefined ? { unconfirmedMatches } : {}),
            },
          },
        },
        variables: { package_status: 'success', dispatch_failed_count: 0 },
      })
      .trim();

  it('says there were no confirmed hits and how many matches need review, beside the recommendation', () => {
    expect(
      summary({ hasConfirmedHit: false, proposalBullets: [REVIEW_BULLET], unconfirmedMatches: 2 })
    ).toBe(
      [
        'No confirmed hits this run, but 2 matches that nothing ties to the report need review. Packaging prepared 1 proposal for analyst review and launched an approval gate for each; the gate is what creates the Proposal. The Investigation stays open until every gate is decided.',
        REVIEW_BULLET,
        '- Recorded 3 coverage knowledge items for Detection Watch.',
      ].join('\n')
    );
  });

  it('counts the matches beside a confirmed hit', () => {
    expect(
      summary({
        hasConfirmedHit: true,
        proposalBullets: [
          '- **Isolate host host-a** on `host-a`: runs `isolate` on approval',
          REVIEW_BULLET,
        ],
        unconfirmedMatches: 1,
      })
    ).toContain(
      '1 match that nothing ties to the report needs review. Packaging prepared 2 proposals for analyst review'
    );
  });

  it('is unchanged for a confirmed hit with no match', () => {
    const bullets = ['- **Isolate host host-a** on `host-a`: runs `isolate` on approval'];
    expect(
      summary({ hasConfirmedHit: true, proposalBullets: bullets, unconfirmedMatches: 0 })
    ).toBe(summary({ hasConfirmedHit: true, proposalBullets: bullets }));
    expect(summary({ hasConfirmedHit: true, proposalBullets: bullets })).toMatch(
      /^Packaging prepared 1 proposal for analyst review/
    );
  });

  it('hands the Worker the count of matches packaging flagged, and 0 when it did not package', () => {
    const emitted = (stepIn(packageReportSteps, 'emit_result')?.with as Record<string, string>)
      .unconfirmed_matches;

    expect(
      evaluateExpression(emitted, {
        steps: { decide_and_package: { output: { status: 'packaged', unconfirmedMatches: 2 } } },
      })
    ).toBe(2);
    expect(
      evaluateExpression(emitted, {
        steps: { decide_and_package: { output: { status: 'run_incomplete', reason: 'x' } } },
      })
    ).toBe(0);
    expect(packageReport.outputs).toEqual(
      expect.arrayContaining([{ name: 'unconfirmed_matches', type: 'number' }])
    );
  });
});

describe('Hunt Watch packaging summary for a no-hit run that leaves the Investigation open', () => {
  const template = (
    stepIn(packageReportSteps, 'resolve_package_summary')?.with as Record<string, string>
  ).package_summary;
  const UNKNOWN_LEAD =
    'The hunt did not finish, so it is unknown whether the environment has a hit.';
  const summary = (
    output: Record<string, unknown>,
    coverageGaps: unknown[],
    closeFailed: boolean
  ): string =>
    createWorkflowLiquidEngine()
      .parseAndRenderSync(template, {
        inputs: { huntStatus: 'retired_incomplete', coverageGaps },
        steps: {
          decide_and_package: {
            output: { status: 'packaged', converged: [], proposals: [], ...output },
          },
          ...(closeFailed
            ? { dismiss_investigation_if_clean: { error: { message: 'patch rejected' } } }
            : {}),
        },
        variables: { package_status: 'run_incomplete', dismiss_close_failed: closeFailed },
      })
      .trim();

  const cases: Array<[string, Record<string, unknown>, boolean, string]> = [
    [
      'an open Proposal holds the close',
      { dismiss: false, dismissHold: 'open_proposal' },
      false,
      'The Investigation still has a Proposal from an earlier run that is pending or executing, so packaging left it open rather than closing it. Decide the existing Proposal first.',
    ],
    [
      'the open Proposal check failed',
      { dismiss: false, dismissHold: 'check_failed' },
      false,
      'Packaging could not verify whether the Investigation has an open Proposal, so it left the Investigation open rather than risk closing it over one.',
    ],
    [
      'the close failed',
      { dismiss: true },
      true,
      'Packaging could not close this Investigation (patch rejected), so it is still open. A manual run targeting this reportId retries the close.',
    ],
  ];

  it.each(cases)(
    'says the outcome is unknown when the hunt did not finish and %s',
    (_label, output, closeFailed, rest) => {
      const text = summary(
        output,
        [{ reason: 'hunt_unfinished', detail: 'no result was recorded' }],
        closeFailed
      );
      expect(text).toBe(`${UNKNOWN_LEAD} ${rest}`);
      expect(text).not.toContain('No confirmed hits');
    }
  );

  it.each(cases)(
    'says there were no confirmed hits when the hunt finished and %s',
    (_label, output, closeFailed, rest) => {
      const text = summary(output, [{ reason: 'input_truncated', detail: 'x' }], closeFailed);
      expect(text).toBe(`No confirmed hits this run. ${rest}`);
      expect(text).not.toContain('unknown whether');
    }
  );
});

describe('Hunt Watch packaging summary for a retired report that keeps an earlier hit', () => {
  const template = (
    stepIn(packageReportSteps, 'resolve_package_summary')?.with as Record<string, string>
  ).package_summary;
  const summary = (hasConfirmedHit: boolean) =>
    createWorkflowLiquidEngine()
      .parseAndRenderSync(template, {
        inputs: {
          huntStatus: 'retired_incomplete',
          hasConfirmedHit,
          coverageGaps: [{ reason: 'hunt_unfinished', detail: 'no result was recorded' }],
        },
        steps: {
          decide_and_package: {
            output: {
              status: 'packaged',
              dismiss: !hasConfirmedHit,
              dismissHold: 'none',
              mintSuppression: 'none',
              converged: [],
              proposals: [],
              coverage: { written: hasConfirmedHit ? [] : [1], skipped: [] },
            },
          },
        },
        variables: { package_status: 'success', dispatch_failed_count: 0 },
      })
      .trim();

  it('says the earlier hit is kept and nothing was changed, not that the outcome is unknown', () => {
    const text = summary(true);
    expect(text).toBe(
      'The hunt did not finish, but the report keeps the confirmed hit an earlier run recorded, so packaging left this Investigation, its Proposals and its coverage knowledge as that run left them.'
    );
    expect(text).not.toContain('unknown whether');
  });

  it('still says the outcome is unknown when the report has no hit', () => {
    const text = summary(false);
    expect(text).toContain('it is unknown whether the environment has a hit');
    expect(text).not.toContain('keeps the confirmed hit');
  });
});

describe('Hunt Watch packaging summary for an incomplete run', () => {
  const template = (
    stepIn(packageReportSteps, 'resolve_package_summary')?.with as Record<string, string>
  ).package_summary;
  const summary = (hasConfirmedHit: boolean) =>
    createWorkflowLiquidEngine()
      .parseAndRenderSync(template, {
        inputs: { huntStatus: 'partial', hasConfirmedHit },
        steps: { decide_and_package: { output: { status: 'run_incomplete' } } },
        variables: { package_status: 'run_incomplete', package_reason: 'no attachment' },
      })
      .trim();

  it('promises a later sweep for a partial run with no confirmed hit', () => {
    expect(summary(false)).toContain('a later sweep hunts this report again');
  });

  it('does not promise a re-hunt when the run had a confirmed hit', () => {
    const message = summary(true);
    expect(message).not.toContain('later sweep');
    expect(message).toContain('stays open for a retry');
  });
});

describe('Hunt Watch dismissal close reason', () => {
  const template = (
    (stepIn(packageReportSteps, 'dismiss_investigation_if_clean')?.with as Record<string, unknown>)
      .updates as Record<string, string>
  ).close_reason;
  const closeReason = (huntStatus: string) =>
    createWorkflowLiquidEngine().parseAndRenderSync(template, { inputs: { huntStatus } }).trim();

  it('closes a fully searched clean run as benign', () => {
    expect(closeReason('success')).toBe('benign');
  });

  it('closes a retired run as other, so it is not mistaken for a full clean close', () => {
    expect(closeReason('retired_incomplete')).toBe('other');
  });
});
