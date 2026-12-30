/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import FLOOR_ALERT_ANALYSIS_WORKFLOW_YAML from './floor_alert_analysis.yaml';
import FLOOR_ALERT_TRIAGE_BATCH_YAML from './floor_alert_triage_batch.yaml';
import FLOOR_ALERT_TRIAGE_REVIEW_YAML from './floor_alert_triage_review.yaml';
import { createWorkflowLiquidEngine } from '../../../../common/utils';
import { convertToWorkflowGraph } from '../../../../graph/build_execution_graph/build_execution_graph';
import type { WorkflowYaml } from '../../../../spec/schema';
import {
  DEFAULT_PARALLEL_MAX_CONCURRENCY,
  DEFAULT_PARALLEL_MAX_FAN_OUT,
} from '../../../../spec/schema';
import { ExecutionStatus } from '../../../../types/latest';

interface YamlStep {
  name: string;
  type?: string;
  with?: Record<string, unknown>;
  steps?: YamlStep[];
  else?: YamlStep[];
  foreach?: string;
  condition?: string;
  if?: string;
  'on-failure'?: { continue?: boolean; fallback?: YamlStep[]; retry?: { 'max-attempts'?: number } };
}

const parsed = parse(FLOOR_ALERT_TRIAGE_BATCH_YAML) as {
  steps: YamlStep[];
};

const flatten = (steps: YamlStep[]): YamlStep[] =>
  steps.flatMap((s) => [
    s,
    ...flatten(s.steps ?? []),
    ...flatten(s.else ?? []),
    ...flatten(s['on-failure']?.fallback ?? []),
  ]);

const allSteps = flatten(parsed.steps);
const stepByName = (name: string) => allSteps.find((s) => s.name === name);

const engine = createWorkflowLiquidEngine();

const renderString = (template: string, context: Record<string, unknown>): string =>
  engine.parseAndRenderSync(template, context);

const evalExpr = (expr: string, context: Record<string, unknown>): unknown => {
  const trimmed = expr.trim();
  if (trimmed.startsWith('${{') && trimmed.endsWith('}}')) {
    return engine.evalValueSync(trimmed.slice(3, -2).trim(), context);
  }
  return renderString(trimmed, context);
};

// ---------------------------------------------------------------------------
// compute_fp_candidates — the Worker's only filter deciding which alert IDs enter
// a close proposal. Exercises a mixed-verdict batch against the confidence floor.
// ---------------------------------------------------------------------------

const fpThresholdExprTemplate = stepByName('build_fp_threshold_expr')?.with
  ?.fp_threshold_expr as string;
const fpCandidateIdsExpr = stepByName('compute_fp_candidates')?.with?.fp_candidate_ids as string;

const computeFpCandidateIds = (
  verdicts: Array<{ alert_id: string; classification: string; confidence_score: number }>,
  autoCloseConfidenceScoreMinThreshold: number
): unknown => {
  const fpThresholdExpr = renderString(fpThresholdExprTemplate, {
    inputs: { confidence_floor: autoCloseConfidenceScoreMinThreshold },
  }).trim();

  return evalExpr(fpCandidateIdsExpr, {
    steps: { classify_alerts: { output: { verdicts } } },
    variables: { fp_threshold_expr: fpThresholdExpr },
  });
};

describe('floor_alert_triage_batch — compute_fp_candidates', () => {
  const mixedVerdictBatch = [
    { alert_id: 'below-floor', classification: 'false_positive', confidence_score: 0.5 },
    { alert_id: 'at-floor', classification: 'false_positive', confidence_score: 0.85 },
    { alert_id: 'above-floor', classification: 'false_positive', confidence_score: 0.95 },
    { alert_id: 'true-positive', classification: 'true_positive', confidence_score: 0.99 },
    { alert_id: 'inconclusive', classification: 'inconclusive', confidence_score: 0.9 },
  ];

  it('includes only false_positive verdicts at or above the confidence floor', () => {
    expect(computeFpCandidateIds(mixedVerdictBatch, 0.85)).toEqual(['at-floor', 'above-floor']);
  });

  it('excludes every candidate when the floor is raised above all scores', () => {
    expect(computeFpCandidateIds(mixedVerdictBatch, 0.96)).toEqual([]);
  });

  it('includes every false_positive verdict when the floor is 0', () => {
    expect(computeFpCandidateIds(mixedVerdictBatch, 0)).toEqual([
      'below-floor',
      'at-floor',
      'above-floor',
    ]);
  });

  it('never includes a true_positive or inconclusive verdict regardless of score', () => {
    const ids = computeFpCandidateIds(mixedVerdictBatch, 0) as string[];
    expect(ids).not.toContain('true-positive');
    expect(ids).not.toContain('inconclusive');
  });
});

describe('floor_alert_triage_batch — Investigations', () => {
  const creates = allSteps.filter((step) => step.type === 'ai.conversation.create');

  // A conversation exists for a new proposal, a failure, or a batch with alerts in no proposal and
  // no proposal to hold them. Otherwise those alerts go into the Investigation of the first proposal.
  it('creates an Investigation only for a new proposal, for a failure or for a batch with no proposal', () => {
    expect(creates.map((step) => step.name).sort()).toEqual([
      'create_batch_investigation',
      'create_classification_empty_investigation',
      'create_classify_failed_investigation',
      'create_grouping_failed_investigation',
      'create_missing_alert_ids_investigation',
      'create_proposal_investigation',
    ]);
    expect(stepByName('create_investigation')).toBeUndefined();
  });

  it('opens each failure Investigation, attaches the alerts that need attention, then comments, and leaves it open', () => {
    const failures = [
      [
        'create_classify_failed_investigation',
        'attach_classify_failed_alerts',
        'post_comment_classify_failed',
        'inputs.alert_ids',
      ],
      [
        'create_classification_empty_investigation',
        'attach_classification_empty_alerts',
        'post_comment_classification_empty',
        'inputs.alert_ids',
      ],
      [
        'create_missing_alert_ids_investigation',
        'attach_missing_alerts',
        'post_comment_missing_alert_ids',
        'steps.classify_alerts.output.missing_alert_ids',
      ],
    ];
    const flat = allSteps.map((step) => step.name);
    failures.forEach(([create, attach, comment, ids]) => {
      expect(flat.indexOf(attach)).toBe(flat.indexOf(create) + 1);
      expect(flat.indexOf(comment)).toBe(flat.indexOf(attach) + 2);
      expect(stepByName(attach)?.foreach).toContain(ids);
      expect(stepByName(comment)?.with?.conversation_id).toBe(
        `{{ steps.${create}.output.conversation_id }}`
      );
    });
    expect(flat.indexOf('post_comment_grouping_failed')).toBe(
      flat.indexOf('create_grouping_failed_investigation') + 1
    );
    // Only the batch Investigation without a proposal is closed; a failure Investigation stays open.
    expect(
      allSteps
        .filter((step) => step.type === 'ai.conversation.metadata.patch')
        .map((step) => step.name)
    ).toEqual(['close_batch_investigation']);
  });

  it('does not set a severity; Alert Analysis leaves it to the user', () => {
    creates.forEach((step) => {
      const metadata = (step.with as { metadata?: Record<string, unknown> }).metadata;
      expect(metadata).toBeDefined();
      expect(metadata).not.toHaveProperty('severity');
    });
  });

  it('posts no progress comments while it classifies, because it has no conversation then', () => {
    const inputs = stepByName('classify_alerts')?.with?.inputs as Record<string, unknown>;
    expect(inputs).not.toHaveProperty('investigationConversationId');
    expect(stepByName('post_comment_triage_started')).toBeUndefined();
    expect(stepByName('post_comment_classification_results')).toBeUndefined();
    expect(stepByName('post_comment_alert_updates')).toBeUndefined();
  });

  it('attaches impact to each new Investigation with its own entities, not to the batch', () => {
    expect(stepByName('attach_impact_gate')).toBeUndefined();
    const step = stepByName('attach_mint_impact');
    expect(step?.type).toBe('investigations.attachImpact');
    expect(step?.['on-failure']?.continue).toBe(true);
    expect(step?.with).toEqual({
      conversationId: '{{ steps.create_proposal_investigation.output.conversation_id }}',
      entities: '${{ steps.process_mints.item.impacted_entities }}',
    });
    const gate = stepByName('attach_mint_impact_gate');
    expect(
      evalExpr(gate?.condition as string, {
        steps: { process_mints: { item: { impacted_entities: [] } } },
      })
    ).toBe(false);
  });

  it('attaches each new proposal its alerts once, by the tag of its Investigation, retrying on failure', () => {
    const attach = stepByName('attach_mint_alerts');
    expect(attach?.type).toBe('ai.attachment.add');
    expect(attach?.foreach).toBeUndefined();
    expect(attach?.with?.data).toEqual({
      tags: [
        'az:triage_investigation:{{ steps.create_proposal_investigation.output.conversation_id }}',
      ],
    });
    expect(attach?.['on-failure']?.retry?.['max-attempts']).toBe(3);
    expect(attach?.['on-failure']?.continue).toBe(true);
  });
});

describe('floor_alert_triage_batch — classify_alerts on-failure', () => {
  const guard = stepByName('guard_classify_succeeded');
  const handler = guard?.steps?.find(({ name }) => name === 'handle_classify_failure');
  const notFoundBranch = handler?.steps ?? [];
  const failedBranch = handler?.else ?? [];
  const byName = (steps: YamlStep[], name: string) => steps.find((step) => step.name === name);
  // What the engine sets when the analysis workflow is gone (`workflow_execute_step_impl.ts`).
  const NOT_FOUND_ERROR = {
    type: 'Error',
    message:
      'Workflow not found: "system-security-floor-alert-analysis" (referenced by step "classify_alerts" in workflow "system-security-floor-alert-triage-batch")',
  };
  const isNotFound = (error: unknown): unknown =>
    evalExpr(handler?.condition as string, { steps: { classify_alerts: { error } } });
  const tagsOf = (step?: YamlStep) =>
    (step?.with?.tags ?? {}) as { tags_to_add?: string[]; tags_to_remove?: string[] };
  const notFound = byName(notFoundBranch, 'release_claims_workflow_not_found');
  const failed = byName(failedBranch, 'release_claims_classify_failed');

  it('retries twice and then reads the error in a guard, because a fallback cannot see it', () => {
    const onFailure = stepByName('classify_alerts')?.['on-failure'];
    expect(onFailure?.retry?.['max-attempts']).toBe(2);
    expect(onFailure?.continue).toBe(true);
    expect(onFailure?.fallback).toBeUndefined();
  });

  it('guards directly after classify_alerts and routes every error through one handler', () => {
    const topLevel = parsed.steps.map((step) => step.name);
    expect(topLevel.indexOf('guard_classify_succeeded')).toBe(
      topLevel.indexOf('classify_alerts') + 1
    );
    expect(guard?.steps?.map((step) => step.name)).toEqual(['handle_classify_failure']);
    expect(
      evalExpr(guard?.condition as string, { steps: { classify_alerts: { error: {} } } })
    ).toBe(false);
    expect(
      evalExpr(guard?.condition as string, {
        steps: { classify_alerts: { error: { type: 'Error', message: 'x' } } },
      })
    ).toBe(true);
  });

  // The window is a rollout that deletes the analysis workflow for a while. Nothing removes
  // `az:triage_failed`, so tagging then would take the alerts out of triage for good. And while
  // the workflow stays missing every sweep plans the same alerts again, so an Investigation per
  // batch would have no upper bound; the failed run already records it.
  it('only releases the alerts, opens no Investigation and fails the run when the workflow was not found', () => {
    expect(isNotFound(NOT_FOUND_ERROR)).toBe(true);
    expect(notFoundBranch.map((step) => step.name)).toEqual([
      'release_claims_workflow_not_found',
      'abort_workflow_not_found',
    ]);
    expect(byName(notFoundBranch, 'abort_workflow_not_found')?.type).toBe('workflow.fail');
    expect(tagsOf(notFound).tags_to_add).toEqual([]);
    expect(tagsOf(notFound).tags_to_remove).toEqual([
      'az:triage_pending',
      'az:triage_exec:{{ execution.id }}',
    ]);
  });

  it.each([
    ['a failed analysis run', { type: 'Error', message: 'Step "classify" failed: model timeout' }],
    ['a disabled analysis workflow', { type: 'Error', message: 'Workflow "x" is disabled' }],
    ['an error with no message', { type: 'Error' }],
  ])(
    'still opens an Investigation, marks the alerts failed and fails the run for %s',
    (_, error) => {
      expect(isNotFound(error)).toBe(false);
      expect(failedBranch.map((step) => step.name)).toEqual([
        'create_classify_failed_investigation',
        'attach_classify_failed_alerts',
        'post_comment_classify_failed',
        'release_claims_classify_failed',
        'abort_classify_failed',
      ]);
      expect(byName(failedBranch, 'abort_classify_failed')?.type).toBe('workflow.fail');
      expect(tagsOf(failed).tags_to_add).toEqual(['az:triage_failed']);
      expect(tagsOf(failed).tags_to_remove).toEqual(tagsOf(notFound).tags_to_remove);
    }
  );
});

describe('floor_alert_triage_batch — guard_classification_nonempty', () => {
  it('compares precomputed counts — `| size` after a filter is invalid Liquid in if-conditions', () => {
    const counts = stepByName('compute_classification_guard_counts');
    const outer = stepByName('guard_classification_nonempty');
    const inner = stepByName('guard_classification_nonempty_inner');

    expect(counts?.with).toEqual({
      alert_count: '${{ steps.load_alerts.output.alerts | size }}',
      verdict_count: '${{ steps.classify_alerts.output.verdicts | size }}',
      missing_alert_count: '${{ steps.classify_alerts.output.missing_alert_ids | size }}',
    });
    expect(outer?.condition).toBe('${{ variables.alert_count > 0 }}');
    expect(inner?.condition).toBe('${{ variables.verdict_count == 0 }}');
    expect(outer?.condition).not.toContain('|');
    expect(inner?.condition).not.toContain('|');
  });

  it('evaluates the precomputed comparisons and rejects `| size > 0`', () => {
    expect(evalExpr('${{ variables.alert_count > 0 }}', { variables: { alert_count: 3 } })).toBe(
      true
    );
    expect(
      evalExpr('${{ variables.verdict_count == 0 }}', { variables: { verdict_count: 0 } })
    ).toBe(true);
    expect(() =>
      evalExpr('${{ steps.load_alerts.output.alerts | size > 0 }}', {
        steps: { load_alerts: { output: { alerts: [{ _id: 'a' }] } } },
      })
    ).toThrow();
  });

  it('does not tell the operator to enable Alert Analysis — that path aborted earlier', () => {
    const comment = stepByName('post_comment_classification_empty');
    const input = (comment?.with as { message?: string } | undefined)?.message ?? '';
    expect(input).toContain('`alertzero_efficient` Model Management feature has no connector');
    // The sub-workflow skips its dedupe on the Worker path, so tags cannot empty the batch.
    expect(input).not.toContain('already carry the analysis tag');
    expect(input).not.toContain('Verify the Alert Analysis workflow is enabled');
  });

  it('warns about missing_alert_ids only on the else branch of the all-empty guard', () => {
    const inner = stepByName('guard_classification_nonempty_inner');
    const missingGuard = stepByName('guard_missing_alert_ids');

    // Not a sibling top-level step of the inner guard — nested under its `else`, so it
    // cannot double-fire alongside post_comment_classification_empty for the all-empty case.
    expect(inner?.steps?.some((s) => s.name === 'guard_missing_alert_ids')).toBe(false);
    expect(inner?.else?.some((s) => s.name === 'guard_missing_alert_ids')).toBe(true);
    expect(missingGuard?.condition).toBe('${{ variables.missing_alert_count > 0 }}');
    expect(missingGuard?.condition).not.toContain('|');
  });

  it('reports the shortfall and warns the missing alerts were not tagged, noted, or closed', () => {
    const comment = stepByName('post_comment_missing_alert_ids');
    const template = (comment?.with as { message?: string } | undefined)?.message ?? '';
    const rendered = renderString(template, {
      variables: { missing_alert_count: 2, alert_count: 5, verdict_count: 3 },
    });

    expect(rendered).toContain('no verdict for 2 of 5 alerts');
    expect(rendered).toContain('NOT tagged, noted, or considered for closure');
    expect(rendered).toContain('3 matched alerts will be triaged');
  });

  it('uses the singular when exactly one alert is missing', () => {
    const comment = stepByName('post_comment_missing_alert_ids');
    const template = (comment?.with as { message?: string } | undefined)?.message ?? '';
    const rendered = renderString(template, {
      variables: { missing_alert_count: 1, alert_count: 2, verdict_count: 1 },
    });

    expect(rendered).toContain('no verdict for 1 of 2 alerts');
    expect(rendered).toContain('That alert was NOT tagged');
    expect(rendered).toContain('only the 1 matched alert will be triaged');
    expect(rendered).toContain('follow up manually on the missing alert.');
  });
});

describe('floor_alert_triage_batch — batch summary', () => {
  const names = parsed.steps.map((step) => step.name);
  const message = (stepByName('log_batch_summary')?.with as { message: string }).message;

  const render = (
    overrides: Record<string, unknown> = {},
    model: { connector_id?: string; agent_id?: string } = {}
  ): string =>
    renderString(message, {
      inputs: { rule_name: 'Noisy rule', rule_id: 'rule-1' },
      steps: {
        classify_alerts: {
          output: {
            true_positive_count: 2,
            false_positive_count: 5,
            inconclusive_count: 1,
            connector_id: '',
            agent_id: '',
            ...model,
          },
        },
      },
      variables: {
        alert_count: 10,
        verdict_count: 9,
        fp_candidate_count: 3,
        group_mints: [],
        group_joins: [],
        ...overrides,
      },
    });

  // Without a conversation, the execution is the only record of what a batch did.
  it('logs what the batch did in a console step, before the run report and the failure that ends the run', () => {
    expect(stepByName('log_batch_summary')?.type).toBe('console');
    expect(names.indexOf('log_batch_summary')).toBeLessThan(names.indexOf('abort_review_failed'));
    expect(names.indexOf('abort_review_failed')).toBeLessThan(
      names.indexOf('report_worker_run_completed')
    );
  });

  it('names the rule and counts every verdict, the alerts without one included', () => {
    const rendered = render();
    expect(rendered).toContain('rule "Noisy rule" (rule-1): 10 alerts.');
    expect(rendered).toContain(
      'Verdicts: 2 true positive, 3 false positive at or above the floor, 2 false positive below the floor, 1 inconclusive, 1 without a verdict.'
    );
  });

  // The attribution comment is gone with the batch conversation, so the summary names the model.
  it('names the connector and the agent when an agent classified the alerts', () => {
    const rendered = render({}, { connector_id: 'conn-1', agent_id: 'agent-1' });
    expect(rendered).toContain('Model: connector `conn-1`, agent `agent-1`.');
  });

  it('names only the connector when a prompt classified the alerts, and nothing when no call was made', () => {
    expect(render({}, { connector_id: 'conn-1', agent_id: '' })).toContain(
      'Model: connector `conn-1`.'
    );
    expect(render({}, { connector_id: '', agent_id: '' })).not.toContain('Model:');
  });

  it('says so when the batch created and joined nothing', () => {
    expect(render()).toContain('No proposal created and no proposal joined.');
  });

  it('names each proposal the batch created and each one it joined', () => {
    const rendered = render({
      group_mints: [{ proposal_id: 'p-1', kind: 'keyed', alert_ids: ['a', 'b'] }],
      group_joins: [{ owner_proposal_id: 'p-0', revision: 3, alert_ids: ['c'] }],
    });
    expect(rendered).toContain('Created proposal p-1 (keyed) for 2 alerts.');
    expect(rendered).toContain('Joined proposal p-0 (revision 3) with 1 alert.');
    expect(rendered).not.toContain('No proposal created');
  });
});

// `kibana.SetAlertTags` validates its body: both lists are required, even when one is empty. A call
// that only adds a tag fails with HTTP 400 at run time, and `continue: true` hides it.
describe('floor_alert_triage_batch — kibana.SetAlertTags calls', () => {
  it('send both tag lists, so none is rejected by the route', () => {
    const calls = allSteps.filter((step) => step.type === 'kibana.SetAlertTags');
    expect(calls.length).toBeGreaterThan(0);
    calls.forEach((step) => {
      const tags = step.with?.tags as Record<string, unknown>;
      expect({ step: step.name, add: Array.isArray(tags?.tags_to_add) }).toEqual({
        step: step.name,
        add: true,
      });
      expect({ step: step.name, remove: Array.isArray(tags?.tags_to_remove) }).toEqual({
        step: step.name,
        remove: true,
      });
    });
  });
});

describe('floor_alert_triage_batch — if-conditions', () => {
  it('keeps every if-condition free of Liquid filters', () => {
    const ifSteps = allSteps.filter((step) => step.type === 'if');
    expect(ifSteps.length).toBeGreaterThan(0);
    for (const step of ifSteps) {
      expect(step.condition).toBeDefined();
      expect(step.condition).not.toContain('|');
    }
  });
});

// ---------------------------------------------------------------------------
// az: tags — written in bulk and in chunks, never one call per alert
// ---------------------------------------------------------------------------
const AZ_TAG_WRITES = [
  {
    step: 'set_az_true_positive_tags',
    idsVariable: 'az_true_positive_ids',
    tagToAdd: 'az:true_positive',
  },
  {
    step: 'set_az_false_positive_tags',
    idsVariable: 'az_false_positive_ids',
    tagToAdd: 'az:false_positive',
  },
  {
    step: 'set_az_inconclusive_tags',
    idsVariable: 'az_inconclusive_ids',
    tagToAdd: 'az:inconclusive',
  },
] as const;

const AZ_TAG_STEPS = AZ_TAG_WRITES.map(({ step }) => step);

describe('floor_alert_triage_batch — az: tags', () => {
  const idsStep = stepByName('compute_az_tag_ids');

  const FLOOR = 0.85;
  const verdicts = [
    { alert_id: 'tp-1', classification: 'true_positive', confidence_score: 0.9 },
    { alert_id: 'fp-1', classification: 'false_positive', confidence_score: 0.9 },
    { alert_id: 'fp-2', classification: 'false_positive', confidence_score: 0.85 },
    { alert_id: 'inc-1', classification: 'inconclusive', confidence_score: 0.5 },
  ];

  const computeIds = (batch: typeof verdicts): Record<string, unknown> => {
    const belowFloorStep = stepByName('compute_below_floor_fp_ids');
    const thresholds = stepByName('build_fp_threshold_expr')?.with as Record<string, string>;
    const variables: Record<string, unknown> = Object.fromEntries(
      Object.entries(thresholds).map(([key, template]) => [
        key,
        renderString(template, { inputs: { confidence_floor: FLOOR } }).trim(),
      ])
    );
    const context = { steps: { classify_alerts: { output: { verdicts: batch } } }, variables };
    Object.entries(belowFloorStep?.with ?? {}).forEach(([key, expr]) => {
      variables[key] = evalExpr(expr as string, context);
    });
    return Object.fromEntries(
      Object.entries(idsStep?.with ?? {}).map(([key, expr]) => [
        key,
        evalExpr(expr as string, context),
      ])
    );
  };

  const loopOf = (name: string) => stepByName(name) as YamlStep;
  const callOf = (name: string) => loopOf(name).steps?.[0];

  const makeIds = (count: number): string[] =>
    Array.from({ length: count }, (_, i) => `alert-${i + 1}`);

  const renderChunks = (name: string, idsVariable: string, ids: string[]): string[][] =>
    JSON.parse(
      renderString((loopOf(name).foreach ?? '').replace(/^\$\{\{/, '{{').trim(), {
        variables: { [idsVariable]: ids },
      })
    );

  const chunkSizeOf = (name: string): number =>
    Number(/chunk: (\d+)/.exec(loopOf(name).foreach ?? '')?.[1]);

  it('walks each id list in chunks, with one SetAlertTags call per chunk', () => {
    AZ_TAG_WRITES.forEach(({ step }) => {
      expect(loopOf(step).type).toBe('foreach');
      expect(loopOf(step).foreach).toContain('| chunk:');
      expect(loopOf(step).steps).toHaveLength(1);
      expect(callOf(step)?.type).toBe('kibana.SetAlertTags');
      expect(callOf(step)?.name).toBe(`${step}_call`);
      expect(callOf(step)?.with?.ids).toBe('${{ foreach.item }}');
    });
  });

  it('partitions the alert ids by classification, every id landing in exactly one class', () => {
    expect(computeIds(verdicts)).toEqual({
      az_true_positive_ids: ['tp-1'],
      az_false_positive_ids: ['fp-1', 'fp-2'],
      az_inconclusive_ids: ['inc-1'],
    });
  });

  // A below-floor false positive is never proposed for closure, so `az:false_positive` would stay
  // on it forever. It is tagged `az:inconclusive` instead.
  it('tags a false positive below the confidence floor inconclusive, not false_positive', () => {
    const ids = computeIds([
      ...verdicts,
      { alert_id: 'fp-low', classification: 'false_positive', confidence_score: 0.4 },
    ]);
    expect(ids.az_false_positive_ids).toEqual(['fp-1', 'fp-2']);
    expect(ids.az_inconclusive_ids).toEqual(['inc-1', 'fp-low']);
  });

  it('marks exactly the confident false positives with az:model_fp, which no other class keeps', () => {
    const tagsOf = (step: string) =>
      (callOf(step)?.with as { tags: { tags_to_add: string[]; tags_to_remove: string[] } }).tags;
    expect(tagsOf('set_az_false_positive_tags').tags_to_add).toEqual([
      'az:false_positive',
      'az:model_fp',
    ]);
    expect(tagsOf('set_az_true_positive_tags').tags_to_remove).toContain('az:model_fp');
    expect(tagsOf('set_az_inconclusive_tags').tags_to_remove).toContain('az:model_fp');
  });

  it('chunks each list at the size the closure review re-tags with', () => {
    // The re-tag step of the review (`alertzero.triage.retagProposalAlerts`) chunks at
    // TAG_CHUNK_SIZE in the alertzero plugin. Not the alert attachments, which are capped at 20 ids a call.
    const reviewChunkSize = 500;
    expect(FLOOR_ALERT_TRIAGE_REVIEW_YAML).toContain('alertzero.triage.retagProposalAlerts');
    AZ_TAG_STEPS.forEach((step) => expect(chunkSizeOf(step)).toBe(reviewChunkSize));
  });

  it.each(AZ_TAG_WRITES)(
    '"$step" splits a large list into bounded chunks that keep every id exactly once',
    ({ step, idsVariable }) => {
      const size = chunkSizeOf(step);
      const ids = makeIds(size * 2 + 200);
      const chunks = renderChunks(step, idsVariable, ids);
      expect(chunks.map((chunk) => chunk.length)).toEqual([size, size, 200]);
      expect(chunks.flat()).toEqual(ids);
    }
  );

  it('sends a single call when the list fits in one chunk', () => {
    AZ_TAG_WRITES.forEach(({ step, idsVariable }) => {
      expect(renderChunks(step, idsVariable, makeIds(3))).toEqual([makeIds(3)]);
    });
  });

  it('makes a bounded number of calls for a large batch, not one per alert', () => {
    const alertCount = 1200;
    const ids = makeIds(alertCount);
    // Every alert is a false positive: only the false-positive write has any chunks.
    const calls = AZ_TAG_WRITES.map(({ step, idsVariable }) => {
      const list = step === 'set_az_false_positive_tags' ? ids : [];
      return renderChunks(step, idsVariable, list).length;
    });
    expect(calls).toEqual([0, 3, 0]);
    expect(calls.reduce((sum, count) => sum + count, 0)).toBeLessThan(alertCount);
  });

  it('never sends an empty `ids`, since a list with no ids chunks to no calls', () => {
    AZ_TAG_WRITES.forEach(({ step, idsVariable }) => {
      expect(renderChunks(step, idsVariable, [])).toEqual([]);
    });
    const ids = computeIds([]);
    expect(Object.values(ids)).toEqual([[], [], []]);
  });

  it('only writes a class tag for the alerts of that class', () => {
    const ids = computeIds([
      { alert_id: 'fp-1', classification: 'false_positive', confidence_score: 0.9 },
    ]);
    const chunksFor = (variable: string, step: string) =>
      renderChunks(step, variable, ids[variable] as string[]);
    expect(chunksFor('az_false_positive_ids', 'set_az_false_positive_tags')).toEqual([['fp-1']]);
    expect(chunksFor('az_true_positive_ids', 'set_az_true_positive_tags')).toEqual([]);
    expect(chunksFor('az_inconclusive_ids', 'set_az_inconclusive_tags')).toEqual([]);
  });

  // The three writes run in order and the last one wins, so an alert id in two classes would end
  // with the last class's tag. The sub-workflow rules that out by failing on duplicate ids.
  it('relies on the analysis sub-workflow failing the run on duplicate alert ids', () => {
    const { steps } = parse(FLOOR_ALERT_ANALYSIS_WORKFLOW_YAML) as { steps: YamlStep[] };
    const reject = flatten(steps).find(({ name }) => name === 'fail_duplicate_caller_alert_ids');
    expect(reject?.type).toBe('workflow.fail');
  });

  it('reads each loop from the list its tag belongs to', () => {
    AZ_TAG_WRITES.forEach(({ step, idsVariable }) => {
      expect(loopOf(step).foreach).toContain(`variables.${idsVariable} `);
    });
  });

  it('adds its own class tag and removes the other two in the same call, never the one it adds', () => {
    const all = ['az:true_positive', 'az:false_positive', 'az:inconclusive'];
    AZ_TAG_WRITES.forEach(({ step, tagToAdd }) => {
      const { tags } = callOf(step)?.with as {
        tags: { tags_to_remove: string[]; tags_to_add: string[] };
      };
      expect(tags.tags_to_add).toEqual(expect.arrayContaining([tagToAdd]));
      // The claim tags leave in the same update, so an alert is never left with a verdict and a
      // claim, or with a claim and no verdict.
      const claimTags = ['az:triage_pending', 'az:triage_exec:{{ execution.id }}'];
      const verdictTags = [...tags.tags_to_remove, ...tags.tags_to_add].filter((tag) =>
        all.includes(tag)
      );
      expect(verdictTags.sort()).toEqual([...all].sort());
      expect(tags.tags_to_remove).toEqual(expect.arrayContaining(claimTags));
    });
  });

  it('retries each write and fails the run when one still fails', () => {
    AZ_TAG_STEPS.forEach((step) => {
      expect(callOf(step)?.['on-failure']?.retry?.['max-attempts']).toBe(3);
      expect(callOf(step)?.['on-failure']?.continue).toBeUndefined();
    });
  });

  it('runs before the verdict notes and the review dispatch', () => {
    const names = parsed.steps.map((step) => step.name);
    expect(names.indexOf('compute_az_tag_ids')).toBeLessThan(names.indexOf(AZ_TAG_STEPS[0]));
    AZ_TAG_STEPS.forEach((step) => {
      expect(names.indexOf(step)).toBeLessThan(names.indexOf('add_verdict_notes'));
    });
  });
});

// ---------------------------------------------------------------------------
// add_verdict_notes — the only verdict note on the Worker path
// ---------------------------------------------------------------------------
describe('floor_alert_triage_batch — add_verdict_notes', () => {
  const noteTemplate = (stepByName('add_verdict_note')?.with?.body as { note: { note: string } })
    .note.note;

  const renderNote = (contributingFactors: string[]) =>
    renderString(noteTemplate, {
      workflow: { spaceId: 'default' },
      execution: { url: 'https://kibana.example.com/app/exec/1' },
      variables: {
        group_mints: [{ alert_ids: ['a1'] }],
        group_joins: [],
        mint_conversation_ids: ['conv-1'],
      },
      foreach: {
        item: {
          alert_id: 'a1',
          classification: 'false_positive',
          confidence_score: 0.9,
          rationale: 'Signed SCCM parent process.',
          contributing_factors: contributingFactors,
        },
      },
    });

  it('links the Investigation and the execution, and carries the supporting details', () => {
    const note = renderNote(['Signed parent', 'Known admin host']);
    expect(note).toContain('/s/default/app/agent_builder/conversations/conv-1');
    expect(note).toContain('(https://kibana.example.com/app/exec/1)');
    expect(note).toContain('**Verdict:** false_positive');
    expect(note).toContain('Signed SCCM parent process.');
    expect(note).toContain('- Signed parent');
    expect(note).toContain('- Known admin host');
  });

  it('omits the contributing factors heading when there are none', () => {
    expect(renderNote([])).not.toContain('Contributing factors');
  });

  // The note sits on the alert, so its link must lead to the Investigation the alert ended up in.
  describe('the Investigation the note links to', () => {
    const noteFor = (alertId: string): string =>
      renderString(noteTemplate, {
        workflow: { spaceId: 'default' },
        execution: { url: 'https://kibana.example.com/app/exec/1' },
        variables: {
          group_mints: [{ alert_ids: ['a1', 'a2'] }, { alert_ids: ['b1'] }],
          mint_conversation_ids: ['conv-mint-0', 'conv-mint-1'],
          group_joins: [{ alert_ids: ['c1'], conversation_id: 'conv-owner' }],
          home_conversation_id: 'conv-mint-0',
        },
        foreach: {
          item: {
            alert_id: alertId,
            classification: 'false_positive',
            confidence_score: 0.9,
            rationale: 'Known.',
            contributing_factors: [],
          },
        },
      });

    it.each([
      ['a2', 'conv-mint-0'],
      ['b1', 'conv-mint-1'],
      ['c1', 'conv-owner'],
    ])('links the note of alert %s to %s', (alertId, conversation) => {
      expect(noteFor(alertId)).toContain(`/conversations/${conversation})`);
    });

    // A true positive, an inconclusive alert or a false positive below the floor is in no proposal,
    // so its note links the Investigation that holds the batch's other alerts.
    it('links an alert that is in no proposal to the batch Investigation', () => {
      expect(noteFor('tp-1')).toContain('/conversations/conv-mint-0)');
    });

    it('builds the retry note with the same link', () => {
      const retryTemplate = (
        stepByName('retry_verdict_note')?.with?.body as { note: { note: string } }
      ).note.note;
      expect(retryTemplate).toBe(noteTemplate);
    });
  });

  // Each alert must get exactly one verdict note, and it is this workflow's, so the sub-workflow
  // must have no step that writes one. Its only note is the error note for an alert it returned
  // no verdict for.
  it('calls a sub-workflow that writes no verdict note of its own', () => {
    const { steps } = parse(FLOOR_ALERT_ANALYSIS_WORKFLOW_YAML) as { steps: YamlStep[] };
    const names = flatten(steps).map(({ name }) => name);
    expect(names).not.toContain('add_verdict_note_to_alert');
    expect(names).not.toContain('write_standalone_verdict_note');
    expect(names).toContain('add_no_data_note_to_alert');
  });

  describe('writing the notes in parallel chunks', () => {
    const loop = stepByName('add_verdict_notes') as YamlStep & {
      concurrency?: { max: number };
      mode?: string;
    };
    const parallel = stepByName('write_note_chunk') as YamlStep & {
      concurrency?: { max: number };
      mode?: string;
    };
    const verdicts = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        alert_id: `alert-${i + 1}`,
        classification: 'false_positive',
      }));

    const renderChunks = (count: number): Array<Array<{ alert_id: string }>> =>
      JSON.parse(
        renderString((loop.foreach ?? '').replace(/^\$\{\{/, '{{').trim(), {
          steps: { classify_alerts: { output: { verdicts: verdicts(count) } } },
        })
      );

    it('loops over chunks of verdicts and fans each chunk out in a parallel step', () => {
      expect(loop.type).toBe('foreach');
      expect(loop.foreach).toContain('chunk: 20');
      expect(parallel.type).toBe('parallel');
      expect(parallel.steps?.map((step) => step.name)).toEqual(['add_verdict_note']);
    });

    it('splits the verdicts into chunks that keep every alert exactly once', () => {
      const chunks = renderChunks(45);
      expect(chunks.map((chunk) => chunk.length)).toEqual([20, 20, 5]);
      expect(chunks.flat().map(({ alert_id: id }) => id)).toEqual(
        verdicts(45).map(({ alert_id: id }) => id)
      );
    });

    it('writes no notes for a run without verdicts', () => {
      expect(renderChunks(0)).toEqual([]);
    });

    // A fan-out that is no larger than the concurrency finishes in one tick; a larger one runs in
    // waves, and every wave reloads the execution state.
    it('keeps each chunk within the concurrency so it finishes in one tick', () => {
      const chunkSize = Number(/chunk: (\d+)/.exec(loop.foreach ?? '')?.[1]);
      expect(parallel.concurrency?.max).toBeGreaterThanOrEqual(chunkSize);
      // The schema ceilings for a parallel step.
      expect(parallel.concurrency?.max).toBeLessThanOrEqual(DEFAULT_PARALLEL_MAX_CONCURRENCY);
      expect(chunkSize).toBeLessThanOrEqual(DEFAULT_PARALLEL_MAX_FAN_OUT);
    });

    // The schema accepts a branch with `on-failure` or `if`; only building the graph rejects it,
    // and in the engine that rejection would be a failed run rather than a failed test.
    it('builds an execution graph, which rejects flow control inside a branch', () => {
      expect(() => convertToWorkflowGraph(parsed as unknown as WorkflowYaml)).not.toThrow();
    });

    it('lets every note in a chunk run even when one fails', () => {
      expect(parallel.mode).toBe('settled');
    });

    it('reads the verdicts for the fan-out from a step output, not from the chunk scope', () => {
      expect(stepByName('current_note_chunk')?.with?.verdicts).toBe('${{ foreach.item }}');
      expect(parallel.foreach).toBe('${{ steps.current_note_chunk.output.verdicts }}');
    });

    // A parallel branch is a straight line of atomic steps: flow control, including `on-failure`
    // and `if`, is rejected when the graph is built.
    it('keeps the branch body free of flow control', () => {
      (parallel.steps ?? []).forEach((step) => {
        expect(step['on-failure']).toBeUndefined();
        expect(step.if).toBeUndefined();
        expect(step.foreach).toBeUndefined();
      });
    });

    describe('retrying the notes that did not complete', () => {
      const collectExpr = stepByName('collect_chunk_failed_notes')?.with
        ?.chunk_failed_verdicts as string;
      const recordExpr = stepByName('record_failed_verdict_notes')?.with
        ?.failed_note_verdicts as string;
      const retry = stepByName('retry_failed_verdict_notes');

      const failedVerdictsOf = (results: unknown[]): unknown =>
        evalExpr(collectExpr, { steps: { write_note_chunk: { output: { results } } } });

      it('collects the verdict of every branch that did not complete', () => {
        const [a, b, c, d] = verdicts(4);
        expect(
          failedVerdictsOf([
            { index: 0, key: a, status: 'completed' },
            { index: 1, key: b, status: 'failed' },
            { index: 2, key: c, status: 'completed' },
            { index: 3, key: d, status: 'timed_out' },
          ])
        ).toEqual([b, d]);
      });

      it('collects nothing when every note completed', () => {
        const [a, b] = verdicts(2);
        expect(
          failedVerdictsOf([
            { index: 0, key: a, status: 'completed' },
            { index: 1, key: b, status: 'completed' },
          ])
        ).toEqual([]);
      });

      const accumulate = (
        accumulated: unknown[],
        chunkFailed: unknown[],
        staleVariable: unknown[] = []
      ): unknown =>
        evalExpr(recordExpr, {
          variables: { failed_note_verdicts: accumulated, chunk_failed_verdicts: staleVariable },
          steps: { collect_chunk_failed_notes: { output: { chunk_failed_verdicts: chunkFailed } } },
        });

      it('accumulates the failures across chunks', () => {
        const [a, b, c] = verdicts(3);
        expect(accumulate([a], [b, c])).toEqual([a, b, c]);
        expect(accumulate([a], [])).toEqual([a]);
      });

      // `variables` is a merge of every data.set output in run order, and an empty value does not
      // reliably shadow the previous chunk's, so a clean chunk after a failed one must not
      // re-add the failed one: the step output is what the accumulator has to read.
      it('does not re-add the failures of an earlier chunk when a later chunk is clean', () => {
        const [a, b] = verdicts(2);
        const afterFailedChunk = accumulate([a], [b]);
        expect(afterFailedChunk).toEqual([a, b]);
        expect(accumulate(afterFailedChunk as unknown[], [], [b])).toEqual([a, b]);
      });

      it('reads the failures from the collecting step, not from a variable', () => {
        expect(recordExpr).toContain(
          'steps.collect_chunk_failed_notes.output.chunk_failed_verdicts'
        );
        expect(recordExpr).not.toContain('variables.chunk_failed_verdicts');
      });

      it('starts the accumulator empty before the first chunk', () => {
        const names = parsed.steps.map((step) => step.name);
        expect(stepByName('init_failed_verdict_notes')?.with?.failed_note_verdicts).toEqual([]);
        expect(names.indexOf('init_failed_verdict_notes')).toBeLessThan(
          names.indexOf('add_verdict_notes')
        );
      });

      it('retries each failed note serially, with the retry the notes always had', () => {
        const retryStep = stepByName('retry_verdict_note');
        expect(retry?.type).toBe('foreach');
        expect(retry?.foreach).toContain('variables.failed_note_verdicts');
        expect(retryStep?.['on-failure']?.retry?.['max-attempts']).toBe(3);
        // A note that still fails is counted, and fails the run after every review was started.
        expect(retryStep?.['on-failure']?.continue).toBe(true);
      });

      it('counts a note that still fails and fails the run at the end', () => {
        const names = parsed.steps.map((step) => step.name);
        expect(stepByName('init_failed_verdict_notes')?.with?.failed_note_count).toBe(0);
        const count = retry?.steps?.find(({ name }) => name === 'count_failed_verdict_note');
        expect(count?.if).toBe('${{ steps.retry_verdict_note.error != blank }}');
        expect(
          evalExpr(count?.with?.failed_note_count as string, {
            variables: { failed_note_count: 1 },
          })
        ).toBe(2);
        const abort = stepByName('abort_note_failed');
        expect(abort?.type).toBe('workflow.fail');
        expect(abort?.if).toBe('${{ variables.failed_note_count > 0 }}');
        expect(names.indexOf('abort_note_failed')).toBeGreaterThan(
          names.indexOf('abort_review_failed')
        );
      });

      // A run that dies while writing notes must not leave tagged alerts with no proposal.
      it('runs after the reviews are started, so a failing note cannot strand the alerts', () => {
        const names = parsed.steps.map((step) => step.name);
        expect(names.indexOf('add_verdict_notes')).toBeGreaterThan(names.indexOf('start_reviews'));
        expect(names.indexOf('retry_failed_verdict_notes')).toBeGreaterThan(
          names.indexOf('add_verdict_notes')
        );
      });

      it('writes the same note as the first attempt', () => {
        expect(stepByName('retry_verdict_note')?.with).toEqual(
          stepByName('add_verdict_note')?.with
        );
      });
    });
  });
});

// ---------------------------------------------------------------------------
// ai.conversation.metadata.patch — required experimental-features gating
//
// The step handler errors when `agentBuilder:experimentalFeatures` is off
// (see agent_builder/server/workflows/steps/update_conversation_metadata.ts).
// Every "close the Investigation" step must survive that: `fallback` alone still
// re-throws the original error afterwards (on_failure/README.md — "workflow still
// fails after fallback execution"), so `continue: true` is required alongside it,
// or the run aborts and any step after the patch (e.g. the outcome comment) never runs.
// ---------------------------------------------------------------------------
describe('floor_alert_triage_batch — where the alerts in no proposal go', () => {
  const route = (mint_count: number, join_count: number) => {
    const variables = {
      mint_count,
      join_count,
      proposal_count: mint_count + join_count,
      home_conversation_id: '',
    };
    const runs = (name: string) =>
      evalExpr((stepByName(name) as { condition: string }).condition, { variables });
    return {
      inMint: runs('home_from_mint'),
      inJoin: runs('home_from_join'),
      // The batch Investigation is created when neither proposal Investigation took them.
      own: !runs('home_from_mint') && !runs('home_from_join'),
    };
  };

  it.each([
    ['no proposal', 0, 0, { inMint: false, inJoin: false, own: true }],
    ['one new proposal', 1, 0, { inMint: true, inJoin: false, own: false }],
    ['one join', 0, 1, { inMint: false, inJoin: true, own: false }],
    ['two new proposals', 2, 0, { inMint: false, inJoin: false, own: true }],
    ['a new proposal and a join', 1, 1, { inMint: false, inJoin: false, own: true }],
  ])('%s', (_label, mints, joins, expected) => {
    expect(route(mints, joins)).toEqual(expected);
  });
});

describe('floor_alert_triage_batch — a failed batch Investigation', () => {
  it('retries the create and then continues, so the planned reviews still start', () => {
    expect(stepByName('create_batch_investigation')?.['on-failure']).toEqual({
      retry: { 'max-attempts': 3, delay: '5s' },
      continue: true,
    });
  });

  it('only records the alerts in an Investigation that exists', () => {
    const gate = stepByName('record_other_alerts') as {
      condition: string;
      steps: Array<{ name: string }>;
    };
    expect(evalExpr(gate.condition, { variables: { home_conversation_id: '' } })).toBe(false);
    expect(evalExpr(gate.condition, { variables: { home_conversation_id: 'conv-1' } })).toBe(true);
    expect(gate.steps.map((step) => step.name)).toEqual([
      'init_other_tag_tracking',
      'tag_other_alerts',
      'attach_other_alerts',
      'count_other_entities',
      'attach_other_impact_gate',
      'post_comment_other_alerts',
      'close_batch_investigation',
      'report_batch_investigation_closed',
    ]);
  });

  it('tags the alerts with the Investigation that holds them, and attaches them only to the batch Investigation', () => {
    expect(stepByName('tag_other_alerts')?.foreach).toBe(
      '${{ variables.other_alert_ids | chunk: 500 | json }}'
    );
    expect(stepByName('tag_other_alert_chunk')?.with?.tags).toEqual({
      tags_to_add: ['az:triage_investigation:{{ variables.home_conversation_id }}'],
      tags_to_remove: [],
    });
    const attach = stepByName('attach_other_alerts');
    expect(attach?.type).toBe('ai.attachment.add');
    expect(attach?.with?.data).toEqual({
      tags: ['az:triage_investigation:{{ variables.home_conversation_id }}'],
    });
    // A proposal's Investigation already has the attachment from when the proposal was created.
    expect(
      evalExpr(attach?.if as string, { variables: { batch_conversation_created: false } })
    ).toBe(false);
    expect(
      evalExpr(attach?.if as string, { variables: { batch_conversation_created: true } })
    ).toBe(true);
  });

  it('does not take the new home when the create failed', () => {
    const set = stepByName('set_home_from_batch_investigation') as { if: string };
    expect(
      evalExpr(set.if, { steps: { create_batch_investigation: { error: { message: 'x' } } } })
    ).toBe(false);
    expect(evalExpr(set.if, { steps: { create_batch_investigation: { output: {} } } })).toBe(true);
  });
});

describe('floor_alert_triage_batch — the entities of the alerts in no proposal', () => {
  it('records them on the Investigation that holds those alerts, without failing the run', () => {
    expect(stepByName('attach_other_impact')?.type).toBe('investigations.attachImpact');
    expect(stepByName('attach_other_impact')?.['on-failure']).toEqual({ continue: true });
    expect(stepByName('attach_other_impact')?.with).toEqual({
      conversationId: '{{ variables.home_conversation_id }}',
      entities: '${{ steps.group_fp_candidates_call.output.other_impacted_entities }}',
    });
  });

  it('attaches none when the grouping step returned none or did not run', () => {
    const count = stepByName('count_other_entities')?.with?.other_entity_count as string;
    const gate = (stepByName('attach_other_impact_gate') as { condition: string }).condition;
    const entities = (list?: unknown[]) => ({
      variables: { no_items: [] },
      steps: {
        group_fp_candidates_call: list ? { output: { other_impacted_entities: list } } : {},
      },
    });
    expect(evalExpr(count, entities([{ id: 'h', name: 'h', type: 'host' }]))).toBe(1);
    expect(evalExpr(count, entities([]))).toBe(0);
    expect(evalExpr(count, entities())).toBe(0);
    expect(evalExpr(gate, { variables: { other_entity_count: 0 } })).toBe(false);
    expect(evalExpr(gate, { variables: { other_entity_count: 2 } })).toBe(true);
  });

  it('hands the grouping step the alerts in no proposal, and runs it for every classified batch', () => {
    const call = stepByName('group_fp_candidates_call');
    expect((call?.with as Record<string, string>).other_alert_ids).toBe(
      '${{ variables.other_alert_ids }}'
    );
    expect(evalExpr(call?.if as string, { variables: { verdict_count: 0 } })).toBe(false);
    expect(evalExpr(call?.if as string, { variables: { verdict_count: 4 } })).toBe(true);
  });
});

describe('floor_alert_triage_batch — ai.conversation.metadata.patch failure handling', () => {
  // The reviews close theirs and a failure Investigation stays open for follow-up. The batch closes
  // only the Investigation it made for a batch with no proposal, and a failed close must not fail the run.
  it('closes only the Investigation of a batch with no proposal, without failing the run', () => {
    const closes = allSteps.filter((step) => step.type === 'ai.conversation.metadata.patch');
    expect(closes.map((step) => step.name)).toEqual(['close_batch_investigation']);
    expect(closes[0]['on-failure']).toEqual({ continue: true });
  });
});

// ---------------------------------------------------------------------------
// Closure review hand-off
//
// Each new closure proposal waits for an analyst, so it lives in its own workflow started with
// `workflow.executeAsync`, one per proposal and each in its own Investigation. This run must not
// wait for them, and must start them only after the tags and notes exist.
// ---------------------------------------------------------------------------
describe('floor_alert_triage_batch — closure review hand-off', () => {
  const stepIndex = (name: string) => parsed.steps.findIndex((step) => step.name === name);

  it('never waits for the closure proposal or its outcome', () => {
    const types = allSteps.map((step) => step.type);
    expect(types).not.toContain('proposals.getProposal');
    expect(
      allSteps.some((step) => step.with?.['workflow-id'] === 'system-create-alertzero-proposal')
    ).toBe(false);
    expect(stepByName('start_fp_review')?.type).toBe('workflow.executeAsync');
  });

  it('starts the reviews after every alert has its az: tag, and before the notes', () => {
    const start = stepIndex('start_reviews');
    AZ_TAG_STEPS.forEach((name) => expect(start).toBeGreaterThan(stepIndex(name)));
    expect(start).toBeLessThan(stepIndex('add_verdict_notes'));
  });

  it('starts one review for each new proposal, and none when there is nothing to close', () => {
    const loop = stepByName('start_reviews');
    expect(loop?.type).toBe('foreach');
    expect(loop?.foreach).toBe('${{ variables.group_mints | json }}');
    expect(loop?.steps?.map((step) => step.name)).toContain('start_fp_review');
    // No grouping step runs without candidates, so the list stays empty.
    expect(
      evalExpr('${{ variables.group_mints | json }}', { variables: { group_mints: [] } })
    ).toBe('[]');
  });

  it('hands the review everything it needs and resolves the autonomy mapping itself', () => {
    const start = stepByName('start_fp_review');
    expect(start?.with?.['workflow-id']).toBe('system-security-floor-alert-triage-review');
    const inputs = start?.with?.inputs as Record<string, string>;
    expect(Object.keys(inputs).sort()).toEqual(
      [
        'autonomy',
        'comment',
        'conversation_id',
        'confidence_floor',
        'fp_candidate_ids',
        'proposal_id',
        'rule_id',
        'rule_name',
        'title',
      ].sort()
    );

    const context = {
      inputs: {
        rule_id: 'rule-1',
        rule_name: 'Noisy rule',
        autonomy: 'supervised',
        confidence_floor: 0.9,
      },
      steps: {
        start_reviews: {
          index: 1,
          item: {
            alert_ids: ['a', 'b'],
            title: 'Close 2 alerts',
            comment: 'Why.',
            proposal_id: 'p-1',
          },
        },
      },
      variables: { mint_conversation_ids: ['conv-0', 'conv-1'] },
    };
    expect(renderString(inputs.rule_id, context)).toBe('rule-1');
    // Each proposal gets its own Investigation: the one at the proposal's position.
    expect(renderString(inputs.conversation_id, context)).toBe('conv-1');
    expect(renderString(inputs.autonomy, context)).toBe('supervised');
    expect(renderString(inputs.title, context)).toBe('Close 2 alerts');
    expect(renderString(inputs.proposal_id, context)).toBe('p-1');
    expect(evalExpr(inputs.fp_candidate_ids, context)).toEqual(['a', 'b']);
    expect(evalExpr(inputs.confidence_floor, context)).toBe(0.9);
  });

  // One review that cannot start must not strand the alerts of the proposals after it.
  it('tries every review, then fails the run once for those that could not start', () => {
    const start = stepByName('start_fp_review');
    expect(start?.['on-failure']?.fallback?.map((step) => step.name)).toEqual([
      'retag_review_not_started',
      'post_comment_review_not_started',
    ]);
    expect(start?.['on-failure']?.continue).toBe(true);

    const abort = stepByName('abort_review_failed');
    expect(abort?.type).toBe('workflow.fail');
    expect(abort?.if).toBe('${{ variables.failed_review_count > 0 }}');
    // Before the run report, which a failed run does not send, as before.
    expect(stepIndex('abort_review_failed')).toBe(stepIndex('abort_note_failed') - 1);
    expect(stepIndex('abort_note_failed')).toBe(stepIndex('report_worker_run_completed') - 1);
    expect(
      evalExpr(stepByName('count_failed_review')?.with?.failed_review_count as string, {
        variables: { failed_review_count: 1 },
      })
    ).toBe(2);
  });

  // Nobody revisits an alert left as az:false_positive, so a review that never ran must not leave one.
  it.each(['retag_review_not_started', 'retag_review_failed'])(
    '"%s" moves every alert of the proposal from az:false_positive to az:inconclusive and keeps az:model_fp',
    (name) => {
      const call = stepByName(name)?.steps?.[0];
      expect(stepByName(name)?.foreach).toContain(
        'steps.start_reviews.item.alert_ids | chunk: 500'
      );
      expect(call?.with?.tags).toEqual({
        tags_to_remove: ['az:false_positive'],
        tags_to_add: ['az:inconclusive'],
      });
      expect(call?.['on-failure']?.continue).toBe(true);
    }
  );

  it('re-tags the candidates, and fails the run, when the alerts cannot be grouped into proposals', () => {
    const group = stepByName('group_fp_candidates_call');
    expect(group?.type).toBe('alertzero.triage.groupFpCandidates');
    expect(group?.['on-failure']?.retry?.['max-attempts']).toBe(3);
    // `fallback` without `continue` re-throws, which fails the run.
    expect(group?.['on-failure']?.continue).toBeUndefined();
    const retag = group?.['on-failure']?.fallback?.find(
      ({ name }) => name === 'retag_grouping_failed'
    );
    expect(retag?.foreach).toContain('variables.fp_candidate_ids | chunk: 500');
    expect(retag?.steps?.[0].with?.tags).toEqual({
      tags_to_remove: ['az:false_positive'],
      tags_to_add: ['az:inconclusive'],
    });
  });

  describe('reading the review status', () => {
    const outcomeTemplate = stepByName('resolve_review_dispatch')?.with?.review_dispatch as string;
    const resolveDispatch = (status: string, error?: unknown): string =>
      renderString(outcomeTemplate, {
        steps: { start_fp_review: { output: { status }, error } },
      }).trim();

    // The status comes from `workflow.executeAsync` itself. A separate read of the execution
    // would need extra privileges and retries, and would add a branch for "could not read".
    it('takes the status from the executeAsync output and never reads the execution again', () => {
      expect(
        allSteps.some(
          (step) =>
            step.type === 'kibana.request' &&
            /executions/.test(String((step.with as { path?: string })?.path))
        )
      ).toBe(false);
      expect(JSON.stringify(parsed)).not.toContain('read_review_execution');
    });

    it.each([
      ['skipped', 'failed'],
      ['failed', 'failed'],
      ['cancelled', 'failed'],
      ['timed_out', 'failed'],
      ['pending', 'started'],
      ['running', 'started'],
      ['waiting_for_child', 'started'],
      ['completed', 'started'],
    ])('resolves the status "%s" to "%s"', (status, expected) => {
      expect(resolveDispatch(status)).toBe(expected);
    });

    it('does not re-tag a dispatch that failed, because its own fallback did', () => {
      expect(resolveDispatch('', { message: 'could not start' })).toBe('not_started');
    });

    // The Worker matches the review's status by string. Tie each literal to the engine's enum so a
    // rename there fails here instead of silently sending every batch down the "started" branch.
    it('only matches statuses the engine can report', () => {
      const matched = [...outcomeTemplate.matchAll(/status == '([a-z_]+)'/g)].map(
        ([, status]) => status
      );
      expect(matched).toEqual(expect.arrayContaining(['skipped', 'failed']));
      matched.forEach((status) => {
        expect(Object.values(ExecutionStatus)).toContain(status);
      });
    });

    it.each([
      ['handle_review_started', 'started'],
      ['handle_review_failed', 'failed'],
    ])('"%s" runs only for the "%s" dispatch', (branchName, dispatch) => {
      expect(stepByName(branchName)?.condition).toBe(
        `\${{ variables.review_dispatch == '${dispatch}' }}`
      );
    });

    it('counts the alerts of a started review as in flight', () => {
      expect(
        evalExpr(stepByName('count_started_alerts')?.with?.started_alert_count as string, {
          variables: { started_alert_count: 3 },
          steps: { start_reviews: { item: { alert_ids: ['a', 'b'] } } },
        })
      ).toBe(5);
    });
  });

  describe('a proposal whose review ended without a decision', () => {
    const branchStepNames = (branchName: string) =>
      flatten(stepByName(branchName)?.steps ?? []).map((step) => step.name);

    // The per-rule limit that used to skip a review, and close the Investigation here, is gone.
    it('has no limit branch, since the review no longer skips a batch', () => {
      expect(stepByName('handle_review_limit')).toBeUndefined();
      expect(stepByName('close_investigation_review_limit')).toBeUndefined();
    });

    it('leaves the proposal Investigation open when the review failed', () => {
      expect(
        flatten(stepByName('handle_review_failed')?.steps ?? []).some(
          (step) => step.type === 'ai.conversation.metadata.patch'
        )
      ).toBe(false);
    });

    it('re-tags and comments in the proposal Investigation', () => {
      expect(branchStepNames('handle_review_failed')).toEqual([
        'retag_review_failed',
        'retag_review_failed_call',
        'post_comment_review_failed',
      ]);
    });

    const renderReviewFailed = (autonomy: string, count: number): string => {
      const template = (stepByName('post_comment_review_failed')?.with as { message: string })
        .message;
      return renderString(template, {
        steps: {
          start_fp_review: { output: { status: 'failed' } },
          start_reviews: { index: 0, item: { alert_ids: Array.from({ length: count }, String) } },
        },
        variables: { mint_conversation_ids: ['conv-0'] },
        inputs: { autonomy },
      });
    };

    it.each([
      [1, 'is re-tagged az:inconclusive', 'it is still open'],
      [3, 'are re-tagged az:inconclusive', 'they are still open'],
    ])(
      'does not claim %i candidate alert(s) are still open when a supervised review failed',
      (count, tagged, stillOpen) => {
        // At supervised autonomy the review can approve and start closing before the Worker
        // reads its status, and a failed close may leave some candidates already closed.
        const rendered = renderReviewFailed('supervised', count);

        expect(rendered).toContain('status: failed');
        expect(rendered).toContain(tagged);
        expect(rendered).toContain('some may already be closed');
        expect(rendered).toContain(`rather than assuming ${stillOpen}`);
        expect(rendered).not.toContain('remain open');
      }
    );

    it.each([
      [1, '1 alert remains open'],
      [3, '3 alerts remain open'],
    ])(
      'says %i candidate alert(s) are still open when a manual review failed',
      (count, expected) => {
        // Manual autonomy closes nothing without a human decision, so a review that ended
        // without one cannot have closed any candidate.
        const rendered = renderReviewFailed('manual', count);

        expect(rendered).toContain('status: failed');
        expect(rendered).toContain(expected);
        expect(rendered).toContain('re-tagged az:inconclusive');
        expect(rendered).not.toContain('may already be closed');
      }
    );
  });

  it('does not claim the proposal was decided when the hand-off comment is written', () => {
    const template = (stepByName('post_comment_review_started')?.with as { message: string })
      .message;
    const rendered = renderString(template, {
      steps: { start_reviews: { index: 0, item: { alert_ids: ['a', 'b'] } } },
      variables: { mint_conversation_ids: ['conv-0'] },
      inputs: { autonomy: 'manual', confidence_floor: 0.85 },
    });

    expect(rendered).toContain('handed to the closure review');
    expect(rendered).toContain('A human decision is required.');
    // An approval posts no outcome comment, so the hand-off must not promise one.
    expect(rendered).toContain('This Investigation is closed when it is decided.');
    expect(rendered).not.toContain('outcome is posted');
  });
});

// ---------------------------------------------------------------------------
// Grouping: joins, new proposals and their Investigations
// ---------------------------------------------------------------------------
describe('floor_alert_triage_batch — grouping', () => {
  const names = parsed.steps.map((step) => step.name);

  it('groups after the tags and before the notes, so each note can link its own Investigation', () => {
    expect(names.indexOf('group_fp_candidates_call')).toBeGreaterThan(
      names.indexOf('tag_pattern_keys')
    );
    ['process_mints', 'process_joins'].forEach((name) =>
      expect(names.indexOf(name)).toBeLessThan(names.indexOf('add_verdict_notes'))
    );
  });

  it('groups only when there are false positives, and falls back to empty lists otherwise', () => {
    const group = stepByName('group_fp_candidates_call');
    expect(evalExpr(group?.if as string, { variables: { fp_candidate_count: 0 } })).toBe(false);
    const resolve = stepByName('resolve_grouping')?.with as Record<string, string>;
    const context = { variables: { no_items: [] }, steps: { group_fp_candidates_call: {} } };
    expect(evalExpr(resolve.group_mints, context)).toEqual([]);
    expect(evalExpr(resolve.group_joins, context)).toEqual([]);
  });

  it('gives each new proposal its own Investigation, alerts, impact, az:proposal and Investigation tags', () => {
    const loop = stepByName('process_mints');
    expect(loop?.foreach).toBe('${{ variables.group_mints | json }}');
    const inner = flatten(loop?.steps ?? []).map((step) => step.name);
    expect(inner).toEqual(
      expect.arrayContaining([
        'create_proposal_investigation',
        'attach_mint_alerts',
        'attach_mint_impact',
        'tag_mint_alert_chunk',
      ])
    );
    expect(stepByName('tag_mint_alert_chunk')?.with?.tags).toEqual({
      tags_to_add: [
        'az:proposal:{{ steps.process_mints.item.proposal_id }}',
        'az:triage_investigation:{{ steps.create_proposal_investigation.output.conversation_id }}',
      ],
      tags_to_remove: [],
    });
    // The first message reports failed tag writes, so the tags are written before it.
    expect(inner.indexOf('tag_mint_alerts')).toBeLessThan(
      inner.indexOf('post_comment_mint_analysis')
    );
  });

  it('records the conversation of each proposal at its position, for the notes and the reviews', () => {
    const wrap = stepByName('wrap_mint_conversation_id')?.with as Record<string, string>;
    const record = stepByName('record_mint_conversation')?.with as Record<string, string>;
    const wrapped = evalExpr(wrap.new_conversation_ids, {
      steps: { create_proposal_investigation: { output: { conversation_id: 'conv-1' } } },
    });
    expect(wrapped).toEqual(['conv-1']);
    expect(
      evalExpr(record.mint_conversation_ids, {
        variables: { mint_conversation_ids: ['conv-0'], new_conversation_ids: wrapped },
      })
    ).toEqual(['conv-0', 'conv-1']);
  });

  describe('when the Investigation of a proposal cannot be created', () => {
    it('retries the create and carries on, so the other proposals still get their review', () => {
      const create = stepByName('create_proposal_investigation');
      expect(create?.['on-failure']).toEqual({
        retry: { 'max-attempts': 3, delay: '5s' },
        continue: true,
      });
    });

    it('keeps the position of the failed proposal with an empty conversation id', () => {
      const record = stepByName('record_mint_without_conversation');
      expect(record?.if).toBe('${{ steps.create_proposal_investigation.error != blank }}');
      expect(
        evalExpr((record?.with as Record<string, string>).mint_conversation_ids, {
          variables: { mint_conversation_ids: ['conv-0'], no_conversation_ids: [''] },
        })
      ).toEqual(['conv-0', '']);
      expect(stepByName('record_mint_conversation')?.if).toBe(
        '${{ steps.create_proposal_investigation.error == blank }}'
      );
    });

    it('attaches nothing and tags nothing to an Investigation that does not exist', () => {
      const fill = stepByName('fill_mint_investigation');
      expect(fill?.condition).toBe('${{ steps.create_proposal_investigation.error == blank }}');
      expect(flatten(fill?.steps ?? []).map((step) => step.name)).toEqual(
        expect.arrayContaining([
          'attach_mint_alerts',
          'post_comment_mint_analysis',
          'attach_mint_impact',
          'tag_mint_alert_chunk',
        ])
      );
    });

    it('starts no review for it and re-tags its alerts, while the others go on', () => {
      expect(stepByName('start_fp_review')?.if).toBe("${{ variables.mint_conversation_id != '' }}");
      const template = stepByName('resolve_review_dispatch')?.with?.review_dispatch as string;
      expect(
        renderString(template, { variables: { mint_conversation_id: '' }, steps: {} }).trim()
      ).toBe('no_investigation');
      expect(
        renderString(template, {
          variables: { mint_conversation_id: 'conv-1' },
          steps: { start_fp_review: { output: { status: 'pending' } } },
        }).trim()
      ).toBe('started');
      expect(stepByName('handle_no_investigation')?.condition).toBe(
        "${{ variables.review_dispatch == 'no_investigation' }}"
      );
      const retag = stepByName('retag_no_investigation');
      expect(retag?.foreach).toContain('steps.start_reviews.item.alert_ids | chunk: 500');
      expect(retag?.steps?.[0].with?.tags).toEqual({
        tags_to_remove: ['az:false_positive'],
        tags_to_add: ['az:inconclusive'],
      });
    });

    it('counts it as a failed review, so the run still reports the failure', () => {
      expect(
        evalExpr(stepByName('count_failed_review')?.if as string, {
          variables: { review_dispatch: 'no_investigation' },
        })
      ).toBe(true);
    });
  });

  it('adds the joined alerts to the owner by its tags, without attaching them, and links just those alerts there', () => {
    const loop = stepByName('process_joins');
    expect(loop?.foreach).toBe('${{ variables.group_joins | json }}');
    expect(stepByName('attach_joined_alerts')).toBeUndefined();
    expect(stepByName('attach_joined_impact')?.type).toBe('investigations.attachImpact');
    expect(stepByName('attach_joined_impact')?.with).toEqual({
      conversationId: '{{ steps.process_joins.item.conversation_id }}',
      entities: '${{ steps.process_joins.item.impacted_entities }}',
    });
    expect(stepByName('tag_joined_alert_chunk')?.with?.tags).toEqual({
      tags_to_add: [
        'az:proposal:{{ steps.process_joins.item.owner_proposal_id }}',
        'az:triage_investigation:{{ steps.process_joins.item.conversation_id }}',
      ],
      tags_to_remove: [],
    });
    expect(flatten(loop?.steps ?? []).map((step) => step.name)).toContain(
      'post_comment_joined_owner'
    );
    expect(stepByName('post_comment_joined_batch')).toBeUndefined();
    const message = (stepByName('post_comment_joined_owner')?.with as { message: string }).message;
    expect(
      renderString(message, {
        workflow: { spaceId: 'team' },
        inputs: { rule_name: 'Rule A' },
        steps: {
          process_joins: {
            item: { alert_ids: ['a', 'b'], revision: 2, alerts_page_query: '?filters=x' },
          },
        },
      })
    ).toContain('[View the added alerts](/s/team/app/security/alerts?filters=x)');
  });

  it('counts the alert chunks that fail to tag and says so in the Investigation', () => {
    [
      ['tag_mint_alert_chunk', 'record_tag_mint_alert_chunk_failure'],
      ['tag_joined_alert_chunk', 'record_tag_joined_alert_chunk_failure'],
      ['tag_other_alert_chunk', 'record_tag_other_alert_chunk_failure'],
    ].forEach(([tag, record]) => {
      expect(stepByName(tag)?.['on-failure']?.continue).toBe(true);
      expect(stepByName(record)?.if).toBe(`\${{ steps.${tag}.error != blank }}`);
    });

    const message = (stepByName('post_comment_joined_owner')?.with as { message: string }).message;
    const render = (failed: number) =>
      renderString(message, {
        workflow: { spaceId: 'team' },
        inputs: { rule_name: 'Rule A' },
        variables: { failed_tag_chunk_count: failed },
        steps: { process_joins: { item: { alert_ids: ['a'], total_alerts: 3, revision: 2 } } },
      });
    expect(render(1)).toContain('Some alerts could not be tagged after retries');
    expect(render(0)).not.toContain('could not be tagged');
  });

  it.each([
    ['post_comment_mint_analysis', 'attach_mint_alerts'],
    ['post_comment_other_alerts', 'attach_other_alerts'],
  ])('says in %s when the alerts attachment failed', (comment, attach) => {
    const message = (stepByName(comment)?.with as { message: string }).message;
    const render = (steps: Record<string, unknown>, failed = 0) =>
      renderString(message, {
        workflow: { spaceId: 'team' },
        inputs: { rule_name: 'Rule A' },
        variables: { failed_tag_chunk_count: failed },
        steps: { process_mints: { item: { alert_ids: ['a'] } }, classify_alerts: {}, ...steps },
      });
    const failedAttach = { [attach]: { error: { message: 'x' } } };
    expect(render(failedAttach, 1)).toContain('The alerts failed to attach after retries');
    expect(render(failedAttach, 1)).not.toContain('could not be tagged');
    expect(render({}, 1)).toContain('Some alerts could not be tagged after retries');
    expect(render({})).not.toContain('⚠️');
  });

  it('reports whether the batch created a conversation, for a proposal, a failure or its own alerts', () => {
    const input = stepByName('report_batch_grouped')?.with as Record<string, string>;
    const count = stepByName('count_grouping')?.with?.mint_count as string;
    expect(evalExpr(count, { variables: { group_mints: [{}, {}] } })).toBe(2);
    const created = (mints: number, failures: number, batchConversation = false) =>
      evalExpr(input.conversation_created, {
        variables: {
          mint_count: mints,
          failure_conversation_count: failures,
          batch_conversation_created: batchConversation,
        },
      });
    expect(created(2, 0)).toBe(true);
    expect(created(0, 0)).toBe(false);
    // A failure that does not end the run (no verdicts, or some alerts without one) opens one too.
    expect(created(0, 1)).toBe(true);
    // A batch of true positives only has no proposal, but its alerts get an Investigation.
    expect(created(0, 0, true)).toBe(true);
  });

  it('reports the grouping after the alerts in no proposal are routed, which may create the Investigation', () => {
    const order = parsed.steps.map((step) => step.name);
    expect(order.indexOf('report_batch_grouped')).toBeGreaterThan(
      order.indexOf('route_other_alerts')
    );
  });

  it('counts the failure Investigations that do not end the run, and only those', () => {
    expect(stepByName('init_failure_conversations')?.with?.failure_conversation_count).toBe(0);
    ['count_classification_empty_conversation', 'count_missing_alert_ids_conversation'].forEach(
      (name) => {
        const expr = stepByName(name)?.with?.failure_conversation_count as string;
        expect(evalExpr(expr, { variables: { failure_conversation_count: 1 } })).toBe(2);
      }
    );
    // A classify or grouping failure fails the run, which reports nothing.
    expect(stepByName('count_classify_failed_conversation')).toBeUndefined();
  });

  it('sends no Investigation id with the batch classification, since the batch has none', () => {
    expect(stepByName('report_batch_classified')?.with).not.toHaveProperty('investigation_id');
  });

  // A truncated lookup must be visible to whoever reads the telemetry or the execution, not only
  // in the server log.
  it('reports whether the batch was grouped, and why not', () => {
    const input = stepByName('report_batch_grouped')?.with as Record<string, string>;
    const grouping = (output?: Record<string, unknown>) =>
      renderString(input.grouping, { steps: { group_fp_candidates_call: { output } } }).trim();
    expect(grouping({ grouping: 'lookup_incomplete' })).toBe('lookup_incomplete');
    expect(grouping({ grouping: 'supervised' })).toBe('supervised');
    expect(grouping(undefined)).toBe('no_candidates');
  });

  it('says in the batch summary whether the batch was grouped', () => {
    const message = (stepByName('log_batch_summary')?.with as { message: string }).message;
    const render = (output?: Record<string, unknown>) =>
      renderString(message, {
        inputs: { rule_name: 'R', rule_id: 'r' },
        steps: {
          classify_alerts: { output: { connector_id: '', agent_id: '' } },
          group_fp_candidates_call: { output },
        },
        variables: {
          alert_count: 1,
          verdict_count: 1,
          fp_candidate_count: 1,
          group_mints: [],
          group_joins: [],
        },
      });
    expect(render({ grouping: 'lookup_incomplete' })).toContain('Grouping: lookup_incomplete.');
    expect(render(undefined)).toContain('Grouping: no_candidates.');
  });

  it('reports the grouping outcome of the batch', () => {
    const input = stepByName('report_batch_grouped')?.with as Record<string, string>;
    const context = {
      steps: {
        group_fp_candidates_call: {
          output: { alerts_joined: 4, proposals_created: 2, alerts_pooled: 1 },
        },
      },
    };
    expect(evalExpr(input.alerts_joined, context)).toBe(4);
    expect(evalExpr(input.proposals_created, context)).toBe(2);
    expect(evalExpr(input.alerts_pooled, context)).toBe(1);
    expect(evalExpr(input.alerts_joined, { steps: { group_fp_candidates_call: {} } })).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// tag_pattern_keys — the key tags that grouping, the proposal summary and Decisions read
// ---------------------------------------------------------------------------
describe('floor_alert_triage_batch — tag_pattern_keys', () => {
  const tagStep = stepByName('tag_pattern_keys');
  const reportStep = stepByName('report_batch_grouped');
  const names = parsed.steps.map((step) => step.name);

  it('runs after every verdict tag is written and before the notes', () => {
    expect(names.indexOf('tag_pattern_keys')).toBeGreaterThan(
      names.indexOf('set_az_inconclusive_tags')
    );
    expect(names.indexOf('tag_pattern_keys')).toBeLessThan(names.indexOf('add_verdict_notes'));
    expect(names.indexOf('report_batch_grouped')).toBeGreaterThan(
      names.indexOf('tag_pattern_keys')
    );
  });

  it('tags the alerts that got a verdict, whatever the verdict, and names the confident false positives', () => {
    const verdicts = [
      { alert_id: 'tp-1', classification: 'true_positive' },
      { alert_id: 'inc-1', classification: 'inconclusive' },
      { alert_id: 'fp-1', classification: 'false_positive' },
    ];
    const context = {
      steps: { classify_alerts: { output: { verdicts } } },
      variables: { fp_candidate_ids: ['fp-1'] },
      workflow: { spaceId: 'team' },
    };
    const input = tagStep?.with as Record<string, string>;

    expect(evalExpr(input.alert_ids, context)).toEqual(['tp-1', 'inc-1', 'fp-1']);
    expect(evalExpr(input.fp_candidate_ids, context)).toEqual(['fp-1']);
    expect(evalExpr(input.space_id, context)).toBe('team');
  });

  it('does not run for a batch with no verdict, which the step rejects as an empty list', () => {
    expect(evalExpr(tagStep?.if as string, { variables: { verdict_count: 0 } })).toBe(false);
    expect(evalExpr(tagStep?.if as string, { variables: { verdict_count: 3 } })).toBe(true);
  });

  // The keys are data for tuning, not part of the verdict, so a failure must not fail triage.
  it('retries, then continues past a failure so the batch still reaches its review', () => {
    expect(tagStep?.['on-failure']?.retry?.['max-attempts']).toBe(3);
    expect(tagStep?.['on-failure']?.continue).toBe(true);
  });

  it('reports the key statistics only when the tags were written', () => {
    const guard = reportStep?.if as string;
    const run = (verdictCount: number, error?: unknown) =>
      evalExpr(guard, {
        variables: { verdict_count: verdictCount },
        steps: { tag_pattern_keys: { error } },
      });

    expect(run(3)).toBe(true);
    expect(run(3, { message: 'failed' })).toBe(false);
    expect(run(0)).toBe(false);
  });
});

describe('floor_alert_triage_batch — compute_other_alerts', () => {
  const verdicts = [
    { alert_id: 'candidate', classification: 'false_positive', confidence_score: 0.95 },
    { alert_id: 'at-floor', classification: 'false_positive', confidence_score: 0.85 },
    { alert_id: 'below-floor', classification: 'false_positive', confidence_score: 0.5 },
    { alert_id: 'true-positive', classification: 'true_positive', confidence_score: 0.99 },
    { alert_id: 'inconclusive', classification: 'inconclusive', confidence_score: 0.3 },
  ];
  const buildExprs = (confidenceFloor: number) => {
    const withBlock = stepByName('build_fp_threshold_expr')?.with as Record<string, string>;
    return {
      fp_threshold_expr: renderString(withBlock.fp_threshold_expr, {
        inputs: { confidence_floor: confidenceFloor },
      }).trim(),
      fp_candidate_expr: renderString(withBlock.fp_candidate_expr, {
        inputs: { confidence_floor: confidenceFloor },
      }).trim(),
    };
  };
  const compute = (batch: typeof verdicts) => {
    const context = {
      steps: { classify_alerts: { output: { verdicts: batch } } },
      variables: buildExprs(0.85),
    };
    const candidates = evalExpr(
      stepByName('compute_fp_candidates')?.with?.fp_candidate_ids as string,
      context
    );
    const others = evalExpr(stepByName('compute_other_alerts')?.with?.other_alert_ids as string, {
      ...context,
      variables: { ...context.variables, fp_candidate_ids: candidates },
    });
    return { candidates, others };
  };

  it('keeps every alert that is not a candidate, and none of the candidates', () => {
    const { candidates, others } = compute(verdicts);

    expect(candidates).toEqual(['candidate', 'at-floor']);
    expect(others).toEqual(['below-floor', 'true-positive', 'inconclusive']);
  });

  it('leaves none when every alert is a candidate', () => {
    expect(compute(verdicts.slice(0, 2)).others).toEqual([]);
  });

  it('splits the batch exactly: a candidate and an other alert never overlap or go missing', () => {
    const { candidates, others } = compute(verdicts);

    expect([...(candidates as string[]), ...(others as string[])].sort()).toEqual(
      verdicts.map(({ alert_id: id }) => id).sort()
    );
  });
});

type Verdict = 'true_positive' | 'inconclusive' | 'low_false_positive' | 'high_false_positive';

// `withoutVerdict` alerts are loaded, but the classification returns them in missing_alert_ids only.
const summarize = (classes: Verdict[], withoutVerdict = 0) => {
  const missingIds = Array.from({ length: withoutVerdict }, (_, index) => `missing-${index}`);
  const verdicts = classes.map((kind, index) => ({
    alert_id: `alert-${index}`,
    classification: kind.endsWith('false_positive') ? 'false_positive' : kind,
    confidence_score: kind === 'low_false_positive' ? 0.4 : 0.9,
  }));
  const countOf = (classification: string) =>
    verdicts.filter((verdict) => verdict.classification === classification).length;
  const inputs = { confidence_floor: 0.85 };
  const steps = {
    classify_alerts: {
      output: {
        verdicts,
        missing_alert_ids: missingIds,
        true_positive_count: countOf('true_positive'),
        false_positive_count: countOf('false_positive'),
        inconclusive_count: countOf('inconclusive'),
      },
    },
  };
  const variables: Record<string, unknown> = { alert_count: verdicts.length + withoutVerdict };
  // Runs the workflow's own data.set steps, so the sentence and the tags share one batch.
  const run = (name: string) => {
    Object.entries(stepByName(name)?.with as Record<string, string>).forEach(([key, expr]) => {
      variables[key] = evalExpr(expr, { inputs, steps, variables });
    });
  };
  ['build_fp_threshold_expr', 'compute_fp_candidates', 'count_fp_candidates'].forEach(run);
  ['compute_below_floor_fp_ids', 'compute_az_tag_ids'].forEach(run);
  // Every batch here has a verdict, so `compute_unverdicted_ids` takes its `else` branch.
  ['unverdicted_ids_missing_only', 'compute_other_alerts', 'count_other_alerts'].forEach(run);

  const context = {
    inputs: { ...inputs, rule_name: 'Rule A' },
    steps: {
      process_mints: { item: { alert_ids: variables.fp_candidate_ids, kind: 'keyed' } },
      ...steps,
      // As the grouping step does: a link only when the model returned inconclusive verdicts.
      group_fp_candidates_call: {
        output: {
          inconclusive_alerts_page_query: countOf('inconclusive') ? '?query=inconclusive' : '',
        },
      },
    },
    variables,
    workflow: { spaceId: 'team' },
  };
  const render = (name: string) =>
    renderString((stepByName(name)?.with as { message: string }).message, context);
  const message = render('post_comment_other_alerts');
  const verdictLine = render('post_comment_mint_analysis')
    .split('\n')
    .find((line) => line.startsWith('Verdicts across the batch:')) as string;
  const inconclusiveTagged = (variables.other_alert_ids as string[]).filter((id) =>
    (variables.az_inconclusive_ids as string[]).includes(id)
  );
  return {
    message,
    verdictLine,
    inconclusiveTagged,
    batchInconclusive: variables.az_inconclusive_ids as string[],
    batchFalsePositive: variables.az_false_positive_ids as string[],
    candidates: variables.fp_candidate_ids as string[],
    others: variables.other_alert_ids as string[],
    unverdicted: variables.unverdicted_ids as string[],
  };
};

const batch = (truePositives: number, inconclusive: number, lowFalsePositives: number) => [
  ...Array<Verdict>(truePositives).fill('true_positive'),
  ...Array<Verdict>(inconclusive).fill('inconclusive'),
  ...Array<Verdict>(lowFalsePositives).fill('low_false_positive'),
];

describe('floor_alert_triage_batch — the summary of the alerts in no proposal', () => {
  it('counts a false positive below the floor as inconclusive, and says where it came from', () => {
    const { message } = summarize(batch(1, 2, 3));

    expect(message).toContain(
      '6 of the 6 analyzed alerts are in no closure proposal: 1 true positive, 5 inconclusive (including 3 false-positive calls below the 0.85 confidence floor).'
    );
    expect(message).not.toContain('false positive below the');
  });

  // A confident false positive is proposed for closure, so it is neither in the count nor in the
  // parenthetical.
  it('counts only the below-floor calls when the batch also has a confident false positive', () => {
    const { message, inconclusiveTagged } = summarize([...batch(1, 1, 2), 'high_false_positive']);

    expect(message).toContain(
      '4 of the 5 analyzed alerts are in no closure proposal: 1 true positive, 3 inconclusive (including 2 false-positive calls below the 0.85 confidence floor).'
    );
    expect(inconclusiveTagged).toHaveLength(3);
  });

  it('words a single below-floor call in the singular', () => {
    expect(summarize(batch(0, 0, 1)).message).toContain(
      '1 inconclusive (including 1 false-positive call below the 0.85 confidence floor).'
    );
  });

  it('adds no parenthetical when no false positive is below the floor', () => {
    const { message } = summarize(batch(1, 2, 0));

    expect(message).toContain('1 true positive, 2 inconclusive.');
    expect(message).not.toContain('false-positive call');
  });

  // The link holds the inconclusive verdicts only, so it must not claim all the tagged alerts.
  it('words the link by what it holds when the count also includes below-floor calls', () => {
    expect(summarize(batch(0, 2, 3)).message).toContain(
      '[View the alerts with an inconclusive verdict]('
    );
    expect(summarize(batch(0, 2, 0)).message).toContain('[View the inconclusive alerts](');
    expect(summarize(batch(0, 0, 3)).message).not.toContain('[View the');
  });

  it.each([1, 3])('reports zero inconclusive for %i true positives only', (truePositives) => {
    expect(summarize(batch(truePositives, 0, 0)).message).toContain(
      `${truePositives} true positive, 0 inconclusive.`
    );
  });

  it('does not count alerts without a verdict as inconclusive', () => {
    const classes: Verdict[] = [...batch(1, 1, 2), 'high_false_positive'];
    const { message, verdictLine, inconclusiveTagged, batchInconclusive, unverdicted } = summarize(
      classes,
      2
    );

    // "analyzed" is every loaded alert; the two without a verdict are in neither count.
    expect(message).toContain(
      '4 of the 7 analyzed alerts are in no closure proposal: 1 true positive, 3 inconclusive (including 2 false-positive calls below the 0.85 confidence floor).'
    );
    expect(unverdicted).toEqual(['missing-0', 'missing-1']);
    expect(inconclusiveTagged).toHaveLength(3);
    expect(batchInconclusive.filter((id) => unverdicted.includes(id))).toEqual([]);
    expect(verdictLine).toBe(summarize(classes).verdictLine);
  });

  // These helpers cannot run a failing step. A grouping failure re-tags the candidates
  // az:inconclusive and re-throws (`retag_grouping_failed`), so no summary is posted. In a run that
  // does post it, no candidate is among the alerts it counts.
  it('never counts a proposal candidate among the alerts in no proposal', () => {
    const { candidates, others } = summarize(
      [...batch(1, 1, 2), 'high_false_positive', 'high_false_positive'],
      1
    );

    expect(candidates).toHaveLength(2);
    expect(others).toHaveLength(4);
    expect(others.filter((id) => candidates.includes(id))).toEqual([]);
  });

  it.each([
    [1, 2, 3, 0, 0],
    [2, 0, 1, 0, 0],
    [0, 4, 0, 0, 0],
    [1, 1, 2, 1, 0],
    [1, 1, 2, 1, 2],
    [0, 0, 0, 2, 1],
    [3, 0, 0, 0, 3],
  ])(
    'states as many inconclusive as are tagged az:inconclusive (%i TP, %i inconclusive, %i low FP, %i high FP, %i without a verdict)',
    (truePositives, inconclusive, lowFalsePositives, highFalsePositives, withoutVerdict) => {
      const { message, inconclusiveTagged } = summarize(
        [
          ...batch(truePositives, inconclusive, lowFalsePositives),
          ...Array<Verdict>(highFalsePositives).fill('high_false_positive'),
        ],
        withoutVerdict
      );

      expect(inconclusiveTagged).toHaveLength(inconclusive + lowFalsePositives);
      expect(message).toContain(`, ${inconclusiveTagged.length} inconclusive`);
    }
  );
});

// The proposal comment and the summary of the other alerts can land in one Investigation. A proposal
// exists only for a batch with a confident false positive, so every batch here has one.
describe('floor_alert_triage_batch — the batch verdicts in the proposal comment', () => {
  it.each([
    [
      [...batch(1, 1, 2), 'high_false_positive'],
      'Verdicts across the batch: 1 false positive (plus 2 false-positive calls below the 0.85 confidence floor, tagged inconclusive), 1 true positive, 3 inconclusive.',
    ],
    [
      [...batch(1, 1, 1), 'high_false_positive'],
      'Verdicts across the batch: 1 false positive (plus 1 false-positive call below the 0.85 confidence floor, tagged inconclusive), 1 true positive, 2 inconclusive.',
    ],
    [
      [...batch(1, 2, 0), 'high_false_positive', 'high_false_positive'],
      'Verdicts across the batch: 2 false positive, 1 true positive, 2 inconclusive.',
    ],
  ] as Array<[Verdict[], string]>)('counts %j as the tags do', (classes, expected) => {
    const { verdictLine, batchInconclusive, batchFalsePositive } = summarize(classes);

    expect(verdictLine.split(' [View')[0]).toBe(expected);
    expect(verdictLine).toContain(`, ${batchInconclusive.length} inconclusive.`);
    expect(verdictLine).toContain(`: ${batchFalsePositive.length} false positive`);
  });

  // Every alert tagged az:inconclusive is in no proposal, so the two totals are the same alerts. The
  // confident false positive is in the batch line only.
  it('states the same inconclusive total as the summary of the alerts in no proposal', () => {
    const { message, verdictLine } = summarize([...batch(1, 1, 2), 'high_false_positive']);

    expect(verdictLine).toContain('1 false positive (plus 2 ');
    expect(verdictLine).toContain(', 1 true positive, 3 inconclusive.');
    expect(message).toContain(
      '4 of the 5 analyzed alerts are in no closure proposal: 1 true positive, 3 inconclusive ('
    );
  });
});

// Both links open the alerts with an inconclusive verdict, so both comments must name them alike.
describe('floor_alert_triage_batch — the link in the proposal comment', () => {
  const linkLabel = (text: string) => text.match(/\[(View the [^\]]+)\]\(/)?.[1];

  it('says it opens the inconclusive verdicts when the count also includes below-floor calls', () => {
    const { verdictLine } = summarize([...batch(0, 1, 2), 'high_false_positive']);

    expect(verdictLine).toContain('[View the alerts with an inconclusive verdict](');
    expect(verdictLine).not.toContain('[View the inconclusive alerts](');
  });

  it('keeps the short label when no false positive is below the floor', () => {
    const { verdictLine } = summarize([...batch(0, 2, 0), 'high_false_positive']);

    expect(verdictLine).toContain('[View the inconclusive alerts](');
  });

  it('uses the same label as the summary of the alerts in no proposal', () => {
    const { message, verdictLine } = summarize([...batch(1, 1, 2), 'high_false_positive']);

    expect(linkLabel(verdictLine)).toBe('View the alerts with an inconclusive verdict');
    expect(linkLabel(message)).toBe(linkLabel(verdictLine));
  });
});
