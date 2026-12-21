/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import { IMPACT_INTERNAL_URL } from '@kbn/agentic-investigations-plugin/common';
import { PROPOSAL_BY_ID_URL } from '@kbn/proposals-common';
import {
  getManagedWorkflowDefinition,
  ALERTZERO_HUNT_WORKFLOW_ID,
  ALERTZERO_HUNT_FIND_OR_CREATE_INVESTIGATION_WORKFLOW_ID,
  ALERTZERO_HUNT_PACKAGE_REPORT_WORKFLOW_ID,
  ALERTZERO_HUNT_PROPOSAL_GATE_WORKFLOW_ID,
  ALERTZERO_HUNT_TECHNOLOGY_GATE_WORKFLOW_ID,
  ALERTZERO_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import {
  API_VERSIONS,
  CANDIDATES_URL,
  FIND_OR_CREATE_INVESTIGATION_URL,
  HUNT_COORDINATOR_URL,
  HUNT_INDEX_SCOPE_URL,
  HuntCoordinatorResult,
  HuntIncompleteness,
  SYSTEM_SECURITY_HUNT_PACKAGE_REPORT_ID,
  SYSTEM_SECURITY_HUNT_PROPOSAL_GATE_ID,
  TECHNOLOGY_GATE_URL,
  WRITE_HUNT_EVIDENCE_URL,
  WriteHuntEvidenceRequestBody,
  WriteHuntEvidenceResponse,
} from '@kbn/alertzero-common';
import { MAX_HUNT_TECHNIQUE_IDS } from '../../../common/hunt_technique_limit';
import { MAX_HUNT_RETRY_ATTEMPTS } from '../../services/watches/hunt/common/write_hunt_evidence';

interface NestedStep {
  name: string;
  type: string;
  if?: string;
  condition?: string;
  with?: Record<string, unknown>;
  steps?: NestedStep[];
  'max-iterations'?: { limit?: number; 'on-limit'?: string };
  timeout?: string;
  'on-failure'?: {
    continue?: boolean;
    retry?: { 'max-attempts'?: number; delay?: string };
    fallback?: NestedStep[];
  };
}

const outputNames = (workflow: { outputs?: ParsedWorkflow['outputs'] }): string[] => {
  const { outputs } = workflow;
  if (!outputs) return [];
  return Array.isArray(outputs)
    ? outputs.map(({ name }) => name)
    : Object.keys(outputs.properties ?? {});
};

interface ParsedWorkflow {
  tags?: string[];
  settings?: { timeout?: string };
  /** Legacy list form, or the JSON-schema form `hunt.yaml` uses to declare array outputs. */
  outputs?:
    | Array<{ name: string; type: string }>
    | { properties?: Record<string, { type?: string }> };
  steps: NestedStep[];
}

/** Includes `on-failure` fallbacks: a step that only runs on the sad path still calls routes. */
const flattenSteps = (steps: NestedStep[]): NestedStep[] =>
  steps.flatMap((step) => [
    step,
    ...flattenSteps(step.steps ?? []),
    ...flattenSteps(step['on-failure']?.fallback ?? []),
  ]);

const parseChild = (workflowId: string): ParsedWorkflow => {
  const definition = getManagedWorkflowDefinition(workflowId);
  if (!definition || !('yaml' in definition) || !definition.yaml) {
    throw new Error(`Missing managed workflow YAML for "${workflowId}"`);
  }
  return parse(definition.yaml) as ParsedWorkflow;
};

const requestSteps = (workflow: ParsedWorkflow): NestedStep[] =>
  flattenSteps(workflow.steps).filter((step) => step.type === 'kibana.request');

const stepNamed = (workflow: ParsedWorkflow, name: string): NestedStep => {
  const step = flattenSteps(workflow.steps).find((candidate) => candidate.name === name);
  if (!step) throw new Error(`Step "${name}" not found`);
  return step;
};

/**
 * The hunt child calls the coordinator over HTTP and writes the evidence the
 * candidate selection gate reads, so its contract with the routes and with
 * build_candidate_query.ts is pinned here rather than discovered at demo time.
 */
describe(ALERTZERO_HUNT_WORKFLOW_ID, () => {
  let workflow: ParsedWorkflow;

  beforeEach(() => {
    workflow = parseChild(ALERTZERO_HUNT_WORKFLOW_ID);
  });

  it('is untagged, so the Worker owns the watch tagging', () => {
    expect(workflow.tags ?? []).toEqual([]);
  });

  it('calls the hunt routes with the version they register', () => {
    const versions = requestSteps(workflow).map(
      (step) => (step.with?.headers as Record<string, string>)['elastic-api-version']
    );
    expect(versions).toEqual(requestSteps(workflow).map(() => API_VERSIONS.internal.v1));
  });
});

describe('system-security-hunt-execute', () => {
  let workflow: ParsedWorkflow;

  beforeEach(() => {
    workflow = parseChild(ALERTZERO_HUNT_WORKFLOW_ID);
  });

  it('sends the coordinator a snake_case run_id, the Investigation to write to, and no technology', () => {
    const body = stepNamed(workflow, 'run_hunt_coordinator').with?.body as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual([
      'conversation_id',
      'report_id',
      'run_id',
      'tier2_when',
      'trigger',
    ]);
    expect(body.conversation_id).toBe('{{ inputs.investigationConversationId }}');
  });

  describe('polls the hidden result attachment the start call named', () => {
    const TERMINAL_CHECK =
      "${{ steps.read_hunt_result.output.data.state != 'completed' and steps.read_hunt_result.output.data.state != 'failed' }}";

    it('loops for at most 108 reads, backstopped by a 30 minute timeout, and never fails the child when it gives up', () => {
      const poll = stepNamed(workflow, 'poll_hunt_coordinator');

      expect(poll.type).toBe('while');
      expect(poll.if).toBe('${{ steps.run_hunt_coordinator.output.result_attachment_id != nil }}');
      expect(poll.condition).toBe(TERMINAL_CHECK);
      expect(poll['max-iterations']).toEqual({ limit: 108, 'on-limit': 'continue' });
      expect(poll.timeout).toBe('30m');
      expect(poll['on-failure']).toEqual({ continue: true });
    });

    it('names the poll it ran in the reason it gives when it stops waiting', () => {
      const { result_reason: reason } = stepNamed(workflow, 'resolve_result_status').with as Record<
        string,
        string
      >;
      const limit = stepNamed(workflow, 'poll_hunt_coordinator')['max-iterations']?.limit;
      const { duration } = stepNamed(workflow, 'poll_delay').with as { duration: string };

      expect(reason).toContain(`${limit} reads, ${duration} apart`);
    });

    it('reads by the id the route returned, never one it rebuilt, and keeps polling through a broken read', () => {
      const read = stepNamed(workflow, 'read_hunt_result');

      expect(read.type).toBe('ai.attachment.read');
      expect(read.with).toEqual({
        conversation_id: '{{ inputs.investigationConversationId }}',
        attachment_id: '{{ steps.run_hunt_coordinator.output.result_attachment_id }}',
      });
      expect(read['on-failure']).toEqual({
        retry: { 'max-attempts': 3, delay: '5s' },
        continue: true,
      });
      expect(JSON.stringify(workflow)).not.toContain('ai.attachment.list');
    });

    it('waits 10s between reads only while the run is not terminal, on the same check the loop uses', () => {
      const wait = stepNamed(workflow, 'wait_if_running');

      expect(wait.type).toBe('if');
      expect(wait.condition).toBe(stepNamed(workflow, 'poll_hunt_coordinator').condition);
      expect(wait.steps?.map((step) => [step.type, step.with])).toEqual([
        ['wait', { duration: '10s' }],
      ]);
    });

    it('deletes the attachment permanently once the outputs are computed, and continues if that fails', () => {
      const names = workflow.steps.map((step) => step.name);
      const remove = stepNamed(workflow, 'delete_hunt_result');

      expect(remove.type).toBe('ai.attachment.delete');
      expect(remove.if).toBe(stepNamed(workflow, 'poll_hunt_coordinator').if);
      expect(remove.with).toEqual({
        conversation_id: '{{ inputs.investigationConversationId }}',
        attachment_id: '{{ steps.run_hunt_coordinator.output.result_attachment_id }}',
        permanent: true,
      });
      expect(remove['on-failure']).toEqual({ continue: true });
      expect(names.indexOf('delete_hunt_result')).toBeGreaterThan(
        names.indexOf('resolve_result_status')
      );
      expect(names.indexOf('delete_hunt_result')).toBeLessThan(names.indexOf('emit_result'));
    });

    // Worker packaging requires every child to complete; no workflow.fail exits.
    it('has no step that fails the workflow, and every fallback completes the child or continues', () => {
      const all = flattenSteps(workflow.steps);
      const withFallback = all.filter((step) => step['on-failure']?.fallback);

      expect(all.filter((step) => step.type === 'workflow.fail')).toEqual([]);
      expect(withFallback.map((step) => step.name)).toEqual([
        'run_hunt_coordinator',
        'add_sse_attachment',
        'add_unconfirmed_sse_attachment',
      ]);
      for (const step of withFallback) {
        for (const fallback of step['on-failure']?.fallback ?? []) {
          const completesChild =
            fallback.type === 'workflow.output' &&
            (fallback as unknown as { status?: string }).status === 'completed';
          expect(completesChild || fallback['on-failure']?.continue === true).toBe(true);
        }
      }
    });
  });

  it('never sends the camelCase runId the coordinator no longer accepts', () => {
    const body = stepNamed(workflow, 'run_hunt_coordinator').with?.body as Record<string, unknown>;
    expect(body).not.toHaveProperty('runId');
  });

  // `buildSseAttachmentId` hashes (space, report, technique) with no run component, so a rerun
  // of the same subject collides. Without the update the surviving card keeps the first run's
  // payload, and packaging -- which matches on the current `run_id` -- cannot see the rerun at all.
  it('upserts the SSE attachment so a rerun refreshes the card instead of conflicting', () => {
    const add = stepNamed(workflow, 'add_sse_attachment');
    const fallback = add['on-failure']?.fallback ?? [];

    expect(fallback.map((step) => step.type)).toEqual(['ai.attachment.update']);
    expect(fallback[0].with?.data).toBe(add.with?.data);
  });

  it('points the SSE update at exactly the id the add used', () => {
    const add = stepNamed(workflow, 'add_sse_attachment');
    const update = stepNamed(workflow, 'update_sse_attachment');

    // Diverging here would make the update create-or-miss a different attachment, which is the
    // same stranded-rerun bug wearing a second id.
    expect(update.with?.attachment_id).toBe(add.with?.id);
    expect(update.with?.conversation_id).toBe(add.with?.conversation_id);
  });

  // `render_inline` is the only thing that shows this card in the thread; the agent does not render it.
  it('shows the SSE card inline on both the add and the update', () => {
    expect(stepNamed(workflow, 'add_sse_attachment').with?.render_inline).toBe(true);
    expect(stepNamed(workflow, 'update_sse_attachment').with?.render_inline).toBe(true);
  });

  // `fallback` alone does not rescue the step: the engine's `ExitTryBlockNodeImpl` re-throws
  // the stored add error after the fallback path completes, so without `continue` the rerun
  // still fails at `attach_sse` even though the update landed (fallback_step/README.md,
  // "With Continue"). The add stays `failed` in the execution detail; the run completes.
  it('lets a successful update fallback finish the add step instead of re-throwing the conflict', () => {
    const add = stepNamed(workflow, 'add_sse_attachment');

    expect(add['on-failure']?.continue).toBe(true);
  });

  // The hunt-once evidence write (last_hunted_at, last_hunt_status and siblings) is a dedicated
  // step calling its own route -- see write_hunt_evidence.test.ts for the `deriveLastHuntStatus` /
  // script-shape coverage this test used to provide at the YAML level when it was still an
  // `elasticsearch.update` step.
  it('records the run once the coordinator has a result, whether or not it completed successfully', () => {
    const step = stepNamed(workflow, 'write_evidence');
    // A confirmed hit on a retryable run must still be written; the route decides what to stamp.
    expect(step.if).toBe("${{ steps.read_hunt_result.output.data.state == 'completed' }}");
    expect(step.with?.path).toBe(`/s/{{ workflow.spaceId }}${WRITE_HUNT_EVIDENCE_URL}`);
  });

  it('sends the techniques the coordinator searched so the route can record them', () => {
    const body = stepNamed(workflow, 'write_evidence').with?.body as Record<string, string>;

    expect(body.searchedTechniqueIds).toBe(
      '${{ steps.read_hunt_result.output.data.result.searched_technique_ids | compact }}'
    );
  });

  it("sends the coordinator's retryable reasons, so the route can tell an outage from a failure that repeats", () => {
    const body = stepNamed(workflow, 'write_evidence').with?.body as Record<string, string>;

    expect(body.retryableReasons).toBe(
      '${{ steps.read_hunt_result.output.data.result.retryable_reasons }}'
    );
  });

  it("sends the coordinator's technology check skip detail, which the stored result keeps and the route accepts", () => {
    const body = stepNamed(workflow, 'write_evidence').with?.body as Record<string, string>;
    const detail = 'Siemens RUGGEDCOM APE1808. Checked: IOC Hunt found no match in any index.';

    expect(body.technologyGateSkipDetail).toBe(
      '${{ steps.read_hunt_result.output.data.result.technology_gate_skip_detail }}'
    );
    // The stored result strips keys it does not list, so the field has to be one of them.
    expect(Object.keys(HuntCoordinatorResult.shape)).toContain('technology_gate_skip_detail');
    expect(
      WriteHuntEvidenceRequestBody.parse({
        reportId: 'report-1',
        runId: 'run-1',
        hasConfirmedHit: false,
        completeness: 'incomplete_final',
        totalHits: 0,
        technologyGateSkipDetail: detail,
      }).technologyGateSkipDetail
    ).toBe(detail);
  });

  describe('a hunt that did not finish', () => {
    // When it runs is evaluated in kbn-workflows' hunt_worker_workflows test.
    it('records the attempt through the evidence route, and continues if that fails', () => {
      const step = stepNamed(workflow, 'write_evidence_gave_up');

      expect(step.type).toBe('kibana.request');
      expect(step.with?.path).toBe(`/s/{{ workflow.spaceId }}${WRITE_HUNT_EVIDENCE_URL}`);
      expect(step['on-failure']).toEqual({ continue: true });
    });

    it('sends a body the route accepts, marked as a give-up with no result', () => {
      const body = stepNamed(workflow, 'write_evidence_gave_up').with?.body;

      expect(WriteHuntEvidenceRequestBody.parse(body)).toEqual({
        reportId: '{{ inputs.reportId }}',
        runId: '{{ inputs.runId }}',
        hasConfirmedHit: false,
        completeness: 'incomplete_retryable',
        totalHits: 0,
        gaveUp: true,
      });
    });

    it('runs before the status is resolved and the result attachment is deleted', () => {
      const names = workflow.steps.map((step) => step.name);

      expect(names.indexOf('write_evidence_gave_up')).toBeGreaterThan(
        names.indexOf('poll_hunt_coordinator')
      );
      expect(names.indexOf('write_evidence_gave_up')).toBeLessThan(
        names.indexOf('resolve_result_status')
      );
      expect(names.indexOf('write_evidence_gave_up')).toBeLessThan(
        names.indexOf('delete_hunt_result')
      );
    });

    it('reads only response fields the evidence route returns', () => {
      const resolved = JSON.stringify(stepNamed(workflow, 'resolve_result_status').with);
      const fields = new Set(
        [...resolved.matchAll(/steps\.write_evidence(?:_gave_up)?\.output\.(\w+)/g)].map(
          ([, field]) => field
        )
      );

      expect([...fields].sort()).toEqual(['keptHit', 'recorded', 'settledByCap']);
      for (const field of fields) {
        expect(WriteHuntEvidenceResponse.parse({ acknowledged: true, [field]: true })).toEqual({
          acknowledged: true,
          [field]: true,
        });
      }
    });

    it('hands packaging a gap reason it knows, so the outcome reads as unknown', () => {
      const step = stepNamed(workflow, 'resolve_unfinished_gap');
      const { gaps } = step.with as { gaps: unknown[] };

      expect(step.if).toBe(stepNamed(workflow, 'write_evidence_gave_up').if);
      expect(gaps.map((gap) => HuntIncompleteness.parse(gap).reason)).toEqual(['hunt_unfinished']);
    });

    it('names the retry bound the route enforces', () => {
      const { result_reason: reason } = stepNamed(workflow, 'resolve_result_status').with as Record<
        string,
        string
      >;

      expect(reason).toContain(`after ${MAX_HUNT_RETRY_ATTEMPTS} attempts in a row`);
      expect(reason).toContain(`${MAX_HUNT_RETRY_ATTEMPTS} attempts in a row ended`);
    });
  });

  it('writes the coordinator narrative as the hunt results message', () => {
    const inputs = stepNamed(workflow, 'write_hunt_results_message').with?.inputs as Record<
      string,
      string
    >;
    expect(inputs.message).toEqual(expect.stringContaining('coordinator.narrative'));
  });

  it('declares the coverage gaps a retired run hands to packaging', () => {
    const emitted = stepNamed(workflow, 'emit_result').with as Record<string, unknown>;
    expect(Object.keys(emitted)).toContain('coverage_gaps');
    expect(outputNames(workflow)).toContain('coverage_gaps');
    expect(
      (workflow.outputs as { properties?: Record<string, { type?: string }> }).properties
        ?.coverage_gaps?.type
    ).toBe('array');
  });

  it('bounds the gap list at the technique cap the packaging step accepts', () => {
    const { result_coverage_gaps: expression } = stepNamed(workflow, 'resolve_result_status')
      .with as Record<string, string>;
    expect(expression).toContain(`slice: 0, ${MAX_HUNT_TECHNIQUE_IDS}`);
  });

  it('exposes the headline, hit, and sse_count the Worker conclusion quotes', () => {
    const emitted = stepNamed(workflow, 'emit_result').with as Record<string, unknown>;
    expect(Object.keys(emitted)).toEqual(expect.arrayContaining(['headline', 'hit', 'sse_count']));
    expect(outputNames(workflow)).toEqual(expect.arrayContaining(['headline', 'hit', 'sse_count']));
  });
});

describe(ALERTZERO_HUNT_FIND_OR_CREATE_INVESTIGATION_WORKFLOW_ID, () => {
  it('opens the story with the report facts and distinguishes a rerun', () => {
    const workflow = parseChild(ALERTZERO_HUNT_FIND_OR_CREATE_INVESTIGATION_WORKFLOW_ID);
    const inputs = stepNamed(workflow, 'write_trigger_message').with?.inputs as Record<
      string,
      string
    >;
    expect(inputs.message).toEqual(expect.stringContaining('report.title'));
    expect(inputs.message).toEqual(expect.stringContaining('report.techniques'));
    expect(inputs.message).toEqual(expect.stringContaining('output.created == true'));
  });
});

describe(ALERTZERO_HUNT_TECHNOLOGY_GATE_WORKFLOW_ID, () => {
  it('is untagged, calls the gate route with the version it registers, and sends a body it accepts', () => {
    const workflow = parseChild(ALERTZERO_HUNT_TECHNOLOGY_GATE_WORKFLOW_ID);
    const request = stepNamed(workflow, 'check_technology');
    const { headers, body, path } = request.with as {
      headers: Record<string, string>;
      body: Record<string, string>;
      path: string;
    };

    expect(workflow.tags ?? []).toEqual([]);
    expect(path).toBe(`/s/{{ workflow.spaceId }}${TECHNOLOGY_GATE_URL}`);
    expect(headers['elastic-api-version']).toBe(API_VERSIONS.internal.v1);
    expect(Object.keys(body).sort()).toEqual(['report_id', 'tier2_when', 'trigger']);
  });

  it('exposes the outcome, technology, reason and what was checked, for the execution history', () => {
    expect(outputNames(parseChild(ALERTZERO_HUNT_TECHNOLOGY_GATE_WORKFLOW_ID)).sort()).toEqual([
      'checked',
      'outcome',
      'technology',
      'why',
    ]);
  });
});

describe(ALERTZERO_HUNT_PACKAGE_REPORT_WORKFLOW_ID, () => {
  it('emits a packaging summary for the Worker conclusion', () => {
    const workflow = parseChild(ALERTZERO_HUNT_PACKAGE_REPORT_WORKFLOW_ID);
    const emitted = stepNamed(workflow, 'emit_result').with as Record<string, unknown>;
    expect(emitted.summary).toEqual(expect.stringContaining('package_summary'));
    expect(outputNames(workflow)).toEqual(expect.arrayContaining(['summary']));
  });
});

describe(ALERTZERO_HUNT_PROPOSAL_GATE_WORKFLOW_ID, () => {
  // The timeout is wall-clock from `startedAt`, so the time this run parks waiting on the
  // escalation gate counts against it. It has to clear the gate's own 168h ceiling (a 72h
  // decision window plus a second 72h for a proposal re-parked on a denial or a failed
  // action) and clear it strictly: this clock starts before the gate is launched, so equal
  // ceilings expire the parent first and lose a decision the analyst already made. 176h is
  // what every other human-gated AlertZero parent uses.
  it('outlives the analyst decision window the escalation gate parks for', () => {
    const workflow = parseChild(ALERTZERO_HUNT_PROPOSAL_GATE_WORKFLOW_ID);

    expect(workflow.settings?.timeout).toBe('176h');
  });

  // Each count is read from its own status-scoped pair (elastic/security-team#19773: a
  // single unfiltered page undercounted past 100 Proposals on an Investigation, since
  // `total` -- not the returned array -- is the accurate count at any volume, and getting
  // it per status needs a per-status query). Every pair still swallows its own failure, so
  // every count has to fall back to its own earlier read -- reading the retry alone means a
  // transient failure on the second call discards a first call that succeeded.
  it('falls back to its own first requery for every settlement count', () => {
    const workflow = parseChild(ALERTZERO_HUNT_PROPOSAL_GATE_WORKFLOW_ID);
    const counts = stepNamed(workflow, 'resolve_settlement_counts').with as Record<string, string>;

    const countToRequeryPrefix: Record<string, string> = {
      created_count: 'created',
      pending_count: 'pending',
      executing_count: 'executing',
    };

    for (const [count, prefix] of Object.entries(countToRequeryPrefix)) {
      expect(counts[count]).toEqual(
        expect.stringContaining(`steps.requery_${prefix}_retry.output`)
      );
      expect(counts[count]).toEqual(
        expect.stringContaining(`default: steps.requery_${prefix}.output`)
      );
    }
  });

  // pending_count/executing_count gate on being *zero*, so a failed pair must never
  // collapse to literal `0` (indistinguishable from "nothing outstanding") -- `1` is the
  // fail-closed sentinel instead. created_count's own `default: 0` is left alone: a 0
  // created count essentially never clears `>= expectedProposalCount`, so it is already
  // fail-safe on its own.
  it('fails closed on pending/executing, not just created, when both reads for a status fail', () => {
    const workflow = parseChild(ALERTZERO_HUNT_PROPOSAL_GATE_WORKFLOW_ID);
    const counts = stepNamed(workflow, 'resolve_settlement_counts').with as Record<string, string>;

    expect(counts.created_count).toEqual(expect.stringContaining('default: 0'));
    expect(counts.pending_count).toEqual(expect.stringContaining('default: 1'));
    expect(counts.executing_count).toEqual(expect.stringContaining('default: 1'));
  });

  // The requery for pending/executing has to actually filter by status server-side --
  // otherwise it is just the unfiltered requery again under a different name, and the
  // fix above doesn't scope anything.
  it.each([
    ['requery_pending', 'pending'],
    ['requery_pending_retry', 'pending'],
    ['requery_executing', 'executing'],
    ['requery_executing_retry', 'executing'],
  ])('%s filters the requery by status: %s', (stepName, status) => {
    const workflow = parseChild(ALERTZERO_HUNT_PROPOSAL_GATE_WORKFLOW_ID);
    const query = stepNamed(workflow, stepName).with?.query as Record<string, unknown>;

    expect(query.status).toBe(status);
  });
});

describe(ALERTZERO_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_WORKFLOW_ID, () => {
  const renderWorker = (): ParsedWorkflow => {
    const definition = getManagedWorkflowDefinition(
      ALERTZERO_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_WORKFLOW_ID
    );
    if (!definition || !('yamlTemplate' in definition) || !definition.yamlTemplate) {
      throw new Error('Missing Worker yamlTemplate');
    }
    const yamlTemplate = definition.yamlTemplate as (values: Record<string, unknown>) => string;
    return parse(
      yamlTemplate({
        settingsVersion: 1,
        autonomyLevel: 'manual',
        scheduleInterval: '4h',
      })
    ) as ParsedWorkflow;
  };

  it('threads the engine execution id, not a nonexistent workflow.runId, to every child', () => {
    const workflow = renderWorker();
    for (const name of ['find_or_create_investigation', 'hunt', 'package_report']) {
      const inputs = stepNamed(workflow, name).with?.inputs as Record<string, string>;
      expect(inputs.runId).toBe('{{ execution.id }}');
    }
  });

  it('closes each branch with the hunt headline, the packaging summary, and the execution link', () => {
    const inputs = stepNamed(renderWorker(), 'write_run_conclusion').with?.inputs as Record<
      string,
      string
    >;
    expect(inputs.message).toEqual(expect.stringContaining('steps.hunt.output.headline'));
    expect(inputs.message).toEqual(expect.stringContaining('steps.package_report.output.summary'));
    expect(inputs.message).toEqual(expect.stringContaining('steps.package_report.output.reason'));
    expect(inputs.message).toEqual(expect.stringContaining('steps.hunt.output.reason'));
    expect(inputs.message).toEqual(expect.stringContaining('execution.url'));
  });
});

// @kbn/alertzero-common's exported ids are checked against the real registered
// workflow ids here, not against a second copy of the same literal --
// this file already safely depends on both @kbn/workflows/managed and
// @kbn/alertzero-common, which is why this cross-check lives here rather than in
// kbn-workflows' own hunt_worker_workflows.test.ts (a platform package with no dependency
// on this solution-specific one).
describe('Hunt Watch public exports (kbn-alertzero-common)', () => {
  it('exports the two feature-child ids matching their real registered ids', () => {
    expect(SYSTEM_SECURITY_HUNT_PACKAGE_REPORT_ID).toBe(ALERTZERO_HUNT_PACKAGE_REPORT_WORKFLOW_ID);
    expect(SYSTEM_SECURITY_HUNT_PROPOSAL_GATE_ID).toBe(ALERTZERO_HUNT_PROPOSAL_GATE_WORKFLOW_ID);
  });

  // No `kibana.request` step in any of the five hunt YAMLs calls a route path that
  // isn't one of the exported constants above -- a stale or hand-typed path string
  // would otherwise only 404 at runtime, on the first sweep that reaches that step.
  describe('every kibana.request step across the six hunt YAMLs', () => {
    const KNOWN_ROUTE_PATHS = new Set<string>([
      HUNT_INDEX_SCOPE_URL,
      CANDIDATES_URL,
      HUNT_COORDINATOR_URL,
      FIND_OR_CREATE_INVESTIGATION_URL,
      WRITE_HUNT_EVIDENCE_URL,
      TECHNOLOGY_GATE_URL,
      // main's own public package, not alertzero's -- Hunt Watch calls it but does not
      // own it, so it is not one of this package's exports.
      '/internal/proposals',
      // The gate reads the Proposal under its id to tell a lost race from any other failed create.
      // Imported rather than typed, with the route's own `{id}` swapped for the gate's template,
      // so a moved route fails here instead of 404ing on the first lost race.
      PROPOSAL_BY_ID_URL.replace('{id}', '{{ inputs.proposalId }}'),
      // Owned by agentic investigations; imported rather than typed so a moved route fails here.
      IMPACT_INTERNAL_URL,
    ]);
    const SPACE_PREFIX = '/s/{{ workflow.spaceId }}';
    const stripSpacePrefix = (path: string): string | undefined =>
      path.startsWith(SPACE_PREFIX) ? path.slice(SPACE_PREFIX.length) : undefined;

    const renderWorker = (): ParsedWorkflow => {
      const definition = getManagedWorkflowDefinition(
        ALERTZERO_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_WORKFLOW_ID
      );
      if (!definition || !('yamlTemplate' in definition) || !definition.yamlTemplate) {
        throw new Error('Missing Worker yamlTemplate');
      }
      const yamlTemplate = definition.yamlTemplate as (values: Record<string, unknown>) => string;
      return parse(
        yamlTemplate({
          settingsVersion: 1,
          autonomyLevel: 'manual',
          scheduleInterval: '4h',
        })
      ) as ParsedWorkflow;
    };

    const rawPaths = [
      renderWorker(),
      parseChild(ALERTZERO_HUNT_FIND_OR_CREATE_INVESTIGATION_WORKFLOW_ID),
      parseChild(ALERTZERO_HUNT_WORKFLOW_ID),
      parseChild(ALERTZERO_HUNT_PACKAGE_REPORT_WORKFLOW_ID),
      parseChild(ALERTZERO_HUNT_PROPOSAL_GATE_WORKFLOW_ID),
      parseChild(ALERTZERO_HUNT_TECHNOLOGY_GATE_WORKFLOW_ID),
    ]
      .flatMap((workflow) => requestSteps(workflow))
      .map((step) => step.with?.path)
      .filter((path): path is string => typeof path === 'string');

    it('calls at least one route', () => {
      expect(rawPaths.length).toBeGreaterThan(0);
    });

    it('is space-addressed rather than an unconditional /s/default', () => {
      expect(rawPaths.filter((path) => stripSpacePrefix(path) === undefined)).toEqual([]);
    });

    it('calls a known route path', () => {
      const strippedPaths = rawPaths.map(stripSpacePrefix).filter((path): path is string => !!path);

      expect(strippedPaths.filter((path) => !KNOWN_ROUTE_PATHS.has(path))).toEqual([]);
    });
  });
});
