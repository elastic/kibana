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
  ALERTZERO_HUNT_PACKAGE_REPORT_WORKFLOW,
  ALERTZERO_HUNT_WORKFLOW,
  ALERTZERO_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_WORKFLOW,
} from '.';
import { WorkflowGraph } from '../../../../graph';
import type { WorkflowYaml } from '../../../../spec/schema';
import type { YamlStep } from '../worker_reports.test_helpers';
import {
  allSteps,
  evalGuard,
  renderValue,
  stepNamed,
  stepsOf,
} from '../worker_reports.test_helpers';

/**
 * What the hunt child hands on after its poll: the findings it attaches, the status it sets, and
 * the outputs the Worker forwards to packaging. Each run is rendered step by step the way the
 * engine renders it, so these tests read the values a run produces rather than the YAML text.
 */

const huntSteps = stepsOf(ALERTZERO_HUNT_WORKFLOW);
const everyHuntStep = allSteps(huntSteps);
const workerSteps = allSteps(stepsOf(ALERTZERO_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_WORKFLOW));
const packageReportSteps = allSteps(stepsOf(ALERTZERO_HUNT_PACKAGE_REPORT_WORKFLOW));

const BASE_CONTEXT = {
  inputs: { investigationConversationId: 'conv-1', reportId: 'rpt-1', runId: 'run-1' },
  execution: { id: 'exec-1' },
  workflow: { spaceId: 'default' },
};

const renderWith = (step: YamlStep, context: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(step.with ?? {}).map(([key, value]) => [key, renderValue(value, context)])
  );

interface HuntRun {
  /** `read_hunt_result`'s last output; absent when every read failed. */
  read?: Record<string, unknown>;
  /** What `write_evidence` returned, used only when its guard lets it run. */
  writeEvidence?: Record<string, unknown>;
  /** What `write_evidence_gave_up` returned, used only when its guard lets it run. */
  gaveUpWrite?: Record<string, unknown>;
}

interface RunContext {
  steps: Record<string, unknown>;
  variables: Record<string, unknown>;
}

/** What `emit_result` renders against, for a run whose coordinator started and was polled. */
const runContext = ({ read, writeEvidence, gaveUpWrite }: HuntRun): RunContext => {
  const steps: Record<string, unknown> = {
    run_hunt_coordinator: {
      output: { run_id: 'run-1', state: 'running', result_attachment_id: 'att-1' },
    },
    ...(read === undefined ? {} : { read_hunt_result: { output: read } }),
  };
  const guardPasses = (name: string) =>
    evalGuard(stepNamed(huntSteps, name), { ...BASE_CONTEXT, steps }) === true;
  if (writeEvidence && guardPasses('write_evidence')) steps.write_evidence = writeEvidence;
  if (gaveUpWrite && guardPasses('write_evidence_gave_up')) {
    steps.write_evidence_gave_up = gaveUpWrite;
  }

  // `data.set` outputs become `variables` for every later step.
  let variables: Record<string, unknown> = {};
  for (const name of ['resolve_unfinished_gap', 'resolve_result_status']) {
    const step = stepNamed(huntSteps, name);
    const context = { ...BASE_CONTEXT, steps, variables };
    if (evalGuard(step, context) === true) {
      const output = renderWith(step, context);
      steps[name] = { output };
      variables = { ...variables, ...output };
    }
  }
  return { steps, variables };
};

const emitResult = ({ steps, variables }: RunContext): Record<string, unknown> =>
  renderWith(stepNamed(huntSteps, 'emit_result'), { ...BASE_CONTEXT, steps, variables });

/** The hunt child's outputs for a run whose coordinator started and was polled. */
const huntOutputs = (run: HuntRun): Record<string, unknown> => emitResult(runContext(run));

const completed = (result: Record<string, unknown>) => ({ data: { state: 'completed', result } });
const STILL_RUNNING = { data: { state: 'running' } };
const written = (output: Record<string, unknown>) => ({
  output: { acknowledged: true, keptHit: false, recorded: true, ...output },
});

describe('the hunt child after its poll', () => {
  describe('the run status', () => {
    const retryable = { completeness: 'incomplete_retryable', message: 'Tier 2 timed out' };

    it.each([
      ['the write left coverage pending', written({ settledByCap: false })],
      ['the evidence write failed', { error: { message: 'HTTP 503' } }],
    ])(
      'is partial for a run with a confirmed hit and a retryable gap when %s',
      (_name, writeEvidence) => {
        expect(
          huntOutputs({
            read: completed({ ...retryable, has_confirmed_hit: true }),
            writeEvidence,
          }).status
        ).toBe('partial');
      }
    );

    it('is retired_incomplete for a run with a confirmed hit and a retryable gap that the ledger cap settled', () => {
      expect(
        huntOutputs({
          read: completed({ ...retryable, has_confirmed_hit: true }),
          writeEvidence: written({ settledByCap: true }),
        }).status
      ).toBe('retired_incomplete');
    });

    it('reports the confirmed hit of a retired run that the ledger cap settled', () => {
      expect(
        huntOutputs({
          read: completed({ ...retryable, has_confirmed_hit: true }),
          writeEvidence: written({ settledByCap: true }),
        }).hit
      ).toBe(true);
    });

    it.each([
      [
        'a retryable run with no hit that left coverage pending',
        { ...retryable, has_confirmed_hit: false },
        written({ settledByCap: false }),
      ],
      [
        'a final run whose evidence write failed',
        { completeness: 'incomplete_final', has_confirmed_hit: false, message: 'gap' },
        { error: { message: 'HTTP 503' } },
      ],
    ])('is partial for %s', (_name, result, writeEvidence) => {
      expect(huntOutputs({ read: completed(result), writeEvidence }).status).toBe('partial');
    });

    it.each([
      ['complete', { completeness: 'complete' }, written({ settledByCap: false }), 'success'],
      [
        'final and recorded',
        { completeness: 'incomplete_final', message: 'gap' },
        written({ settledByCap: false }),
        'retired_incomplete',
      ],
      [
        'retryable with no hit, settled by the ledger cap',
        retryable,
        written({ settledByCap: true }),
        'retired_incomplete',
      ],
    ])('is not partial for a completed run that is %s', (_name, result, writeEvidence, status) => {
      expect(huntOutputs({ read: completed(result), writeEvidence }).status).toBe(status);
    });

    it('carries no hunt_unfinished gap on a partial run', () => {
      const outputs = huntOutputs({
        read: completed({
          ...retryable,
          incomplete: [{ reason: 'tier2_timeout', detail: 'Tier 2 timed out' }],
        }),
        writeEvidence: written({ settledByCap: false }),
      });

      expect({
        status: outputs.status,
        reasons: (outputs.coverage_gaps as Array<{ reason: string }>).map(({ reason }) => reason),
      }).toEqual({ status: 'partial', reasons: ['tier2_timeout'] });
    });

    describe('when the poll gave up on a coordinator still running', () => {
      it.each([
        ['counted the attempt', written({ settledByCap: false })],
        ['retired the report at the retry bound', written({ settledByCap: true })],
        [
          'retired a report that keeps an earlier hit',
          written({ settledByCap: true, keptHit: true }),
        ],
        ['found the report already settled', written({ settledByCap: false, recorded: false })],
        ['could not record the attempt', { error: { message: 'HTTP 500' } }],
      ])('is never partial when the write %s', (_name, gaveUpWrite) => {
        const { status, coverage_gaps: gaps } = huntOutputs({ read: STILL_RUNNING, gaveUpWrite });

        expect({
          partial: status === 'partial',
          leadingGap: (gaps as Array<{ reason: string }>)[0]?.reason,
        }).toEqual({ partial: false, leadingGap: 'hunt_unfinished' });
      });

      it('is retired_incomplete with no coordinator result when the attempt reached the retry bound', () => {
        const outputs = huntOutputs({
          read: STILL_RUNNING,
          gaveUpWrite: written({ settledByCap: true }),
        });

        expect({
          status: outputs.status,
          hit: outputs.hit,
          behaviors: outputs.behaviors,
          sse_count: outputs.sse_count,
          report_intent_targets: outputs.report_intent_targets,
          tier2_invoked: outputs.tier2_invoked,
        }).toEqual({
          status: 'retired_incomplete',
          hit: false,
          behaviors: [],
          sse_count: 0,
          report_intent_targets: [],
          tier2_invoked: false,
        });
      });
    });
  });

  describe('the order of attach, evidence and status', () => {
    const graph = WorkflowGraph.fromWorkflowDefinition(
      parse(ALERTZERO_HUNT_WORKFLOW.yaml) as WorkflowYaml
    );
    const nodesOf = (stepId: string) =>
      graph.getAllNodes().filter((node) => node.stepId === stepId);
    // Every node a step compiles to (its loop, guard, fallback and continue nodes) is upstream of
    // every node of the later step.
    const runsBefore = (earlier: string, later: string): boolean =>
      nodesOf(later).every((laterNode) => {
        const upstream = new Set(graph.getAllPredecessors(laterNode.id).map(({ id }) => id));
        return nodesOf(earlier).every(({ id }) => upstream.has(id));
      });

    it.each([
      ['attach_sse', 'write_evidence'],
      ['add_sse_attachment', 'write_evidence'],
      ['update_sse_attachment', 'write_evidence'],
      ['write_evidence', 'resolve_result_status'],
      ['write_evidence_gave_up', 'resolve_result_status'],
      ['resolve_result_status', 'emit_result'],
    ])('runs %s before %s', (earlier, later) => {
      expect({
        compiled: nodesOf(earlier).length > 0 && nodesOf(later).length > 0,
        before: runsBefore(earlier, later),
      }).toEqual({ compiled: true, before: true });
    });

    it('lets a later step read the status as variables.result_status', () => {
      const { steps, variables } = runContext({
        read: completed({ completeness: 'incomplete_final', message: 'gap' }),
        writeEvidence: written({ settledByCap: false }),
      });
      const { resolve_result_status: _statusStep, ...stepsWithoutIt } = steps;

      expect(emitResult({ steps: stepsWithoutIt, variables }).status).toBe('retired_incomplete');
    });
  });

  describe('a finding attached a second time', () => {
    const attach = stepNamed(huntSteps, 'attach_sse') as YamlStep & { foreach?: string };
    const add = stepNamed(everyHuntStep, 'add_sse_attachment');
    const [rewrite] = add['on-failure']?.fallback ?? [];
    // The coordinator builds the same id for the same space, report and technique on every run.
    const SAME_ID = 'sse-hunt-stable-id';
    const secondRunItem = {
      attachment_id: SAME_ID,
      data: { run_id: 'run-2', technique_id: 'T1078.004', severity: 'high' },
    };
    const renderItem = (step: YamlStep) =>
      renderWith(step, { ...BASE_CONTEXT, foreach: { item: secondRunItem } });

    it('loops over the findings the coordinator prepared', () => {
      expect(
        renderValue(attach.foreach, {
          steps: { read_hunt_result: { output: completed({ sse: [secondRunItem] }) } },
        })
      ).toEqual([secondRunItem]);
    });

    it('adds each finding under the id the coordinator built for it', () => {
      expect(renderItem(add)).toEqual(
        expect.objectContaining({ id: SAME_ID, data: secondRunItem.data })
      );
    });

    it("rewrites the finding under the same id with this run's payload when the add fails", () => {
      expect({
        type: rewrite?.type,
        with: rewrite ? renderItem(rewrite) : undefined,
      }).toEqual({
        type: 'ai.attachment.update',
        with: {
          conversation_id: 'conv-1',
          attachment_id: SAME_ID,
          data: secondRunItem.data,
          render_inline: true,
        },
      });
    });

    it('compiles the rewrite as the fallback of the add, and neither fails the hunt', () => {
      const graph = WorkflowGraph.fromWorkflowDefinition(
        parse(ALERTZERO_HUNT_WORKFLOW.yaml) as WorkflowYaml
      );
      const atomicNodeOf = (stepId: string) =>
        graph.getAllNodes().find((node) => node.stepId === stepId && node.type === 'atomic');
      const addNode = atomicNodeOf('add_sse_attachment');
      const rewriteNode = atomicNodeOf('update_sse_attachment');
      const upstream = rewriteNode
        ? graph.getAllPredecessors(rewriteNode.id).map(({ id }) => id)
        : [];

      expect({
        rewriteIsTheFallback: upstream.includes('enterFallbackPath_add_sse_attachment'),
        rewriteFollowsASuccessfulAdd: addNode !== undefined && upstream.includes(addNode.id),
        addContinues: graph.getNode('enterContinue_add_sse_attachment')?.type,
        rewriteContinues: graph.getNode('enterContinue_update_sse_attachment')?.type,
      }).toEqual({
        rewriteIsTheFallback: true,
        rewriteFollowsASuccessfulAdd: false,
        addContinues: 'enter-continue',
        rewriteContinues: 'enter-continue',
      });
    });
  });

  describe('the "Needs review" findings', () => {
    const attachUnconfirmed = stepNamed(huntSteps, 'attach_unconfirmed_sse') as YamlStep & {
      foreach?: string;
    };
    const addUnconfirmed = stepNamed(everyHuntStep, 'add_unconfirmed_sse_attachment');
    const [rewriteUnconfirmed] = addUnconfirmed['on-failure']?.fallback ?? [];
    const graph = WorkflowGraph.fromWorkflowDefinition(
      parse(ALERTZERO_HUNT_WORKFLOW.yaml) as WorkflowYaml
    );
    const nodesOf = (stepId: string) =>
      graph.getAllNodes().filter((node) => node.stepId === stepId);
    const runsBefore = (earlier: string, later: string): boolean =>
      nodesOf(later).every((laterNode) => {
        const upstream = new Set(graph.getAllPredecessors(laterNode.id).map(({ id }) => id));
        return nodesOf(earlier).every(({ id }) => upstream.has(id));
      });

    const SAME_ID = 'sse-unconfirmed-stable-id';
    const unconfirmedItem = {
      attachment_id: SAME_ID,
      data: { run_id: 'run-2', unconfirmed_technique_id: 'T1543.002', severity: 'low' },
    };
    const confirmedItem = {
      attachment_id: 'sse-confirmed-id',
      data: { run_id: 'run-2', corroborated_technique_id: 'T1078.004', severity: 'high' },
    };
    const final = { completeness: 'incomplete_final', message: 'gap' };
    const retryable = { completeness: 'incomplete_retryable', message: 'gap' };

    /** Whether the loop runs, judged with the status `resolve_result_status` set for the run. */
    const attachesOn = (run: HuntRun): unknown => {
      const { steps, variables } = runContext(run);
      return evalGuard(attachUnconfirmed, { ...BASE_CONTEXT, steps, variables });
    };

    it.each([
      ['a final run that recorded its evidence', final, written({ settledByCap: false })],
      [
        'a retryable run with no hit that the ledger cap settled',
        retryable,
        written({ settledByCap: true }),
      ],
      [
        'a retryable run with a confirmed hit that the ledger cap settled',
        { ...retryable, has_confirmed_hit: true },
        written({ settledByCap: true }),
      ],
    ])('runs on %s, which retires the report', (_name, result, writeEvidence) => {
      const run = {
        read: completed({ ...result, unconfirmed_sse: [unconfirmedItem] }),
        writeEvidence,
      };

      expect({
        status: huntOutputs(run).status,
        attaches: attachesOn(run),
      }).toEqual({ status: 'retired_incomplete', attaches: true });
    });

    it('attaches the review finding of a settled confirmed-hit run and tells packaging to open the review beside the hit', () => {
      const unlinkedBehavior = {
        technique_id: 'T1543.002',
        title: 'Hunt: T1543.002 Systemd Service',
        validated_esql: 'FROM logs-endpoint.events.process-* | LIMIT 100',
        confidence: 0.9,
        execution: {
          executed: true,
          row_count: 4,
          hit: false,
          inconclusive_reason: 'unlinked_to_report',
        },
      };
      const run = {
        read: completed({
          ...retryable,
          has_confirmed_hit: true,
          sse: [confirmedItem],
          unconfirmed_sse: [unconfirmedItem],
          tier2: { behaviors: [unlinkedBehavior] },
        }),
        writeEvidence: written({ settledByCap: true, keptHit: true }),
      };
      const { steps, variables } = runContext(run);
      const outputs = emitResult({ steps, variables });
      const workerInputs = stepNamed(workerSteps, 'package_report').with?.inputs as Record<
        string,
        unknown
      >;
      const forwarded = (name: string) =>
        renderValue(workerInputs[name], { steps: { hunt: { output: outputs } } });

      expect({
        attaches: attachesOn(run),
        items: renderValue(attachUnconfirmed.foreach, {
          steps: { read_hunt_result: { output: run.read } },
        }),
        huntStatus: forwarded('huntStatus'),
        hasConfirmedHit: forwarded('hasConfirmedHit'),
        behaviors: forwarded('behaviors'),
      }).toEqual({
        attaches: true,
        items: [unconfirmedItem],
        huntStatus: 'retired_incomplete',
        hasConfirmedHit: true,
        behaviors: [unlinkedBehavior],
      });
    });

    it.each([
      ['a retryable run that left coverage pending', retryable, written({ settledByCap: false })],
      ['a final run whose evidence write failed', final, { error: { message: 'HTTP 503' } }],
      [
        'a retryable run with a confirmed hit that left coverage pending',
        { ...retryable, has_confirmed_hit: true },
        written({ settledByCap: false }),
      ],
    ])('does not run on %s, which is partial', (_name, result, writeEvidence) => {
      const run = {
        read: completed({ ...result, unconfirmed_sse: [unconfirmedItem] }),
        writeEvidence,
      };

      expect({
        status: huntOutputs(run).status,
        attaches: attachesOn(run),
      }).toEqual({ status: 'partial', attaches: false });
    });

    it('does not run on a retired run that prepared no "Needs review" finding', () => {
      expect(attachesOn({ read: completed(final), writeEvidence: written({}) })).toBe(false);
    });

    it.each([
      [
        'a give-up that retires the report',
        { read: STILL_RUNNING, gaveUpWrite: written({ settledByCap: true }) },
        'retired_incomplete',
      ],
      ['a poll whose every read failed', {}, 'failed'],
    ])('is skipped, with no error, on %s', (_name, run: HuntRun, status) => {
      const { steps, variables } = runContext(run);
      const context = { ...BASE_CONTEXT, steps, variables };

      expect({
        status: variables.result_status,
        attaches: evalGuard(attachUnconfirmed, context),
        items: renderValue(attachUnconfirmed.foreach, context),
      }).toEqual({ status, attaches: false, items: undefined });
    });

    it('loops over the "Needs review" findings, never the confirmed ones', () => {
      expect(
        renderValue(attachUnconfirmed.foreach, {
          steps: {
            read_hunt_result: {
              output: completed({ sse: [confirmedItem], unconfirmed_sse: [unconfirmedItem] }),
            },
          },
        })
      ).toEqual([unconfirmedItem]);
    });

    it.each([
      ['resolve_result_status', 'attach_unconfirmed_sse'],
      ['attach_unconfirmed_sse', 'emit_result'],
      ['add_unconfirmed_sse_attachment', 'emit_result'],
      ['update_unconfirmed_sse_attachment', 'emit_result'],
    ])('runs %s before %s', (earlier, later) => {
      expect({
        compiled: nodesOf(earlier).length > 0 && nodesOf(later).length > 0,
        before: runsBefore(earlier, later),
      }).toEqual({ compiled: true, before: true });
    });

    it('adds each finding as a card under the id the coordinator built for it', () => {
      expect({
        type: addUnconfirmed.type,
        with: renderWith(addUnconfirmed, { ...BASE_CONTEXT, foreach: { item: unconfirmedItem } }),
      }).toEqual({
        type: 'ai.attachment.add',
        with: {
          conversation_id: 'conv-1',
          id: SAME_ID,
          type: 'security.significant_security_event',
          data: unconfirmedItem.data,
          description: 'Hunt Watch significant security event',
          render_inline: true,
        },
      });
    });

    it("rewrites the finding under the same id with this run's payload when the add fails", () => {
      expect({
        type: rewriteUnconfirmed?.type,
        with: rewriteUnconfirmed
          ? renderWith(rewriteUnconfirmed, { ...BASE_CONTEXT, foreach: { item: unconfirmedItem } })
          : undefined,
      }).toEqual({
        type: 'ai.attachment.update',
        with: {
          conversation_id: 'conv-1',
          attachment_id: SAME_ID,
          data: unconfirmedItem.data,
          render_inline: true,
        },
      });
    });

    it('compiles the rewrite as the fallback of the add, and neither fails the hunt', () => {
      const atomicNodeOf = (stepId: string) =>
        graph.getAllNodes().find((node) => node.stepId === stepId && node.type === 'atomic');
      const addNode = atomicNodeOf('add_unconfirmed_sse_attachment');
      const rewriteNode = atomicNodeOf('update_unconfirmed_sse_attachment');
      const upstream = rewriteNode
        ? graph.getAllPredecessors(rewriteNode.id).map(({ id }) => id)
        : [];

      expect({
        rewriteIsTheFallback: upstream.includes('enterFallbackPath_add_unconfirmed_sse_attachment'),
        rewriteFollowsASuccessfulAdd: addNode !== undefined && upstream.includes(addNode.id),
        addContinues: graph.getNode('enterContinue_add_unconfirmed_sse_attachment')?.type,
        rewriteContinues: graph.getNode('enterContinue_update_unconfirmed_sse_attachment')?.type,
      }).toEqual({
        rewriteIsTheFallback: true,
        rewriteFollowsASuccessfulAdd: false,
        addContinues: 'enter-continue',
        rewriteContinues: 'enter-continue',
      });
    });

    it.each([
      ['beside a confirmed finding', [confirmedItem], 1],
      ['with no confirmed finding', undefined, 0],
    ])('leaves sse_count the number of confirmed findings %s', (_name, sse, count) => {
      expect(
        huntOutputs({
          read: completed({
            ...final,
            ...(sse ? { sse } : {}),
            unconfirmed_sse: [unconfirmedItem, { ...unconfirmedItem, attachment_id: 'other' }],
          }),
          writeEvidence: written({ settledByCap: false }),
        }).sse_count
      ).toBe(count);
    });
  });

  describe('the behaviors handed to packaging', () => {
    const match = {
      technique_id: 'T1078.004',
      title: 'Hunt: T1078.004 Cloud Accounts',
      validated_esql: 'FROM logs-aws.cloudtrail-* | LIMIT 100',
      confidence: 0.8,
      execution: {
        executed: true,
        row_count: 100,
        hit: false,
        inconclusive_reason: 'unlinked_to_report',
        row_limit_reached: true,
      },
    };
    const confirmed = {
      technique_id: 'T1110.003',
      title: 'Hunt: T1110.003 Password Spraying',
      validated_esql: 'FROM logs-aws.cloudtrail-* | LIMIT 100',
      confidence: 0.9,
      execution: { executed: true, row_count: 3, hit: true },
    };
    const unexecuted = { technique_id: 'T1059', title: 'Hunt: T1059 Command and Scripting' };
    const tier2 = { behaviors: [unexecuted, match, confirmed] };

    it.each([
      ['a complete run', 'complete', written({ settledByCap: false })],
      ['a partial run', 'incomplete_retryable', written({ settledByCap: false })],
      ['a run the ledger cap settled', 'incomplete_retryable', written({ settledByCap: true })],
      ['a retired run', 'incomplete_final', written({ settledByCap: false })],
      ['a run whose evidence write failed', 'incomplete_final', { error: { message: 'HTTP 503' } }],
    ])('emits every executed behavior, unchanged, on %s', (_name, completeness, writeEvidence) => {
      expect(
        huntOutputs({ read: completed({ completeness, message: 'm', tier2 }), writeEvidence })
          .behaviors
      ).toEqual([match, confirmed]);
    });

    // The expression Workers at versions 9 and 10 send. A stored Worker keeps it while the hunt
    // child and the packaging child are replaced, so the child's output must keep reading through it.
    const STORED_WORKER_BEHAVIORS_INPUT = '${{ steps.hunt.output.behaviors | compact }}';

    it('is what the Worker sends packaging, through the expression stored Workers carry', () => {
      const workerInputs = stepNamed(workerSteps, 'package_report').with?.inputs as Record<
        string,
        unknown
      >;
      const huntOutput = huntOutputs({
        read: completed({ completeness: 'incomplete_final', message: 'm', tier2 }),
        writeEvidence: written({ settledByCap: false }),
      });

      expect({
        current: workerInputs.behaviors,
        rendered: renderValue(STORED_WORKER_BEHAVIORS_INPUT, {
          steps: { hunt: { output: huntOutput } },
        }),
      }).toEqual({ current: STORED_WORKER_BEHAVIORS_INPUT, rendered: [match, confirmed] });
    });

    it('reaches the packaging step whole, with every field the hunt set', () => {
      const { triggers } = parse(ALERTZERO_HUNT_PACKAGE_REPORT_WORKFLOW.yaml) as {
        triggers?: Array<{
          inputs?: { properties?: Record<string, { items?: { additionalProperties?: boolean } }> };
        }>;
      };
      const declared = triggers?.[0]?.inputs?.properties?.behaviors;
      const decide = stepNamed(packageReportSteps, 'decide_and_package');

      expect({
        keepsUndeclaredFields: declared?.items?.additionalProperties,
        rendered: renderValue(decide.with?.behaviors, {
          inputs: { behaviors: [match, confirmed] },
        }),
      }).toEqual({ keepsUndeclaredFields: true, rendered: [match, confirmed] });
    });
  });
});
