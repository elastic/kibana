/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Tuning-decision eval for the managed `system-security-rule-tuning-worker` +
 * `system-security-rule-tuning-review` workflows.
 *
 * Drives the real workflow end-to-end: each example seeds one rule plus a cluster of
 * analyst-dismissed (false-positive) alerts, triggers the worker's sweep (which fans out
 * one review per rule), auto-approves each review's gate, and grades the review's
 * `diagnose_rule` step's structured change_type against the golden label.
 *
 * Each task seeds a UNIQUE rule uuid and fresh alert ids per run. The workflow's re-harvest
 * guard tags reviewed alerts and excludes them from later sweeps, so reusing a rule uuid
 * across repetitions would make the second and later repetitions harvest nothing and score
 * 0 for reasons unrelated to the model — the same isolation contract as the alert-analysis
 * suite's `already_analyzed` gate.
 *
 * Evaluators:
 *   - ChangeTypeAccuracy (CODE, primary): predicted tuning path == golden label.
 *   - ValidProposal (CODE, structural): structured output conforms to the workflow's
 *     fail-closed gate contract (a summary on every branch plus that branch's payload
 *     fields; a query only on a rule type the workflow can actually preview and apply).
 *     Expected to saturate at 1.0 — it is a smoke check, never a discriminating metric.
 *   - Tool Routing (CODE, trace-based): the diagnose step called
 *     `investigate-rule.get_alerts_by_ids` successfully rather than answering from the prompt alone.
 *   - TuningQuality (LLM): the summary is grounded in the seeded FP evidence.
 *
 * Every dataset run ends with a per-evaluator reliability line
 * (see src/evaluators/run_summary.ts): mean ± CI95 (n=N) plus SATURATED(no signal) for
 * evaluators that discriminated nothing. Saturated evaluators are reported, never
 * averaged into a pass/fail claim.
 */

import type { Client as TraceEsClient } from '@elastic/elasticsearch';
import type { HttpHandler } from '@kbn/core/public';
import { expect } from '@kbn/scout/api';
import { tags } from '@kbn/scout';
import type { EsClient } from '@kbn/scout';
import type { ToolingLog } from '@kbn/tooling-log';
import { selectEvaluators, type EvaluationDataset, type Example } from '@kbn/evals';
import { evaluate } from '../src/evaluate';
import {
  cancelExecutions,
  runRuleTuningWorkflow,
  type RuleTuningVerdict,
} from '../src/workflow_task';
import {
  changeTypeAccuracy,
  changeTypeAccuracyUncontested,
  changeTypeAccuracyDefensible,
  validProposal,
} from '../src/evaluators';
import { VALID_PROPOSAL_CONTROLS } from '../src/evaluator_control';
import {
  assertToolSpansReachable,
  createToolRoutingEvaluator,
} from '../src/evaluators/tool_routing';
import { createTuningOutcomeEvaluators } from '../src/evaluators/tuning_outcome';
import { logRunSummary, withScoreCollection, type ScoreSink } from '../src/evaluators/run_summary';
import { type ChangeType } from '../src/constants';
import { assertInvestigateRuleCatalogState } from '../src/agent_builder_catalog';
import { ensureAlertsIndexReady } from '../src/alerts_index';
import { datasetNameFor, selectFixtures } from '../src/fixture_selection';
import { createTuningQualityJudge, type JudgeFailure } from '../src/judge';
import { assertRunMeasured, measureExample, type FixtureVerdict } from '../src/run_measured';
import { assertWorkflowModelMatches, type ConnectorLike } from '../src/model_attribution';
import {
  seedRuleAndFpAlerts,
  cleanupSeededArtifacts,
  type SeededEvidence,
} from './seed_fp_cluster';

/** Experiment/dataset name. Also the label on every per-evaluator summary line. */
const DATASET_NAME = 'security: rule-tuning-workflow-decision';

/** Golden tuning-path fixtures, covering every branch of the review workflow's `oneOf` but
 * `schedule`.
 *
 * LABEL DERIVATION: the review workflow's `diagnose_rule` schema is a root `oneOf` of
 * six const branches — exception (+`exception_entries`), query (+`proposed_query`),
 * risk_score (+`proposed_risk_score`/`proposed_severity`), threshold
 * (+`proposed_threshold_value`/`proposed_threshold_field`/`proposed_threshold_cardinality`),
 * schedule (+`proposed_interval`/`proposed_from`) and manual (summary only) —
 * and its prompt asks for the branch whose criteria the entity evidence actually meets.
 * Every label here is one of those six, derived from the fixture's own description and
 * seeded entity profile:
 *
 *   - `exception`: one repeated, known-good entity the rule can be excepted on.
 *   - `query`: FPs spread across unrelated entities sharing an over-broad query term.
 *   - `risk_score`: real detections the description asks to be downgraded.
 *   - `threshold`: a `threshold` rule whose count sits just under a benign ceiling —
 *     several distinct hosts each fire just above it, with no entity shared across
 *     hosts for an exception or query to key on.
 *   - `manual`: no automated branch applies — every entity is distinct with no shared
 *     key and nothing separates benign from malicious. A cluster that shares one
 *     identifiable entity is `exception`, whatever the rule type or alert volume
 *     (exception-first is the intended contract).
 *
 * Distribution: 17 exception / 8 query / 6 risk_score / 2 threshold / 6 manual
 * (39 total). No fixture expects `schedule`. Labels are
 * PRELIMINARY until validated on the live stack: the first full run is a
 * characterization baseline, and any relabel must go through the golden-label
 * characterization test in the same commit.
 */
const TUNING_FIXTURES: Array<{
  id: string;
  expected: ChangeType;
  ruleType: string;
  description: string;
}> = [
  {
    id: 'fp-host-exception',
    expected: 'exception',
    ruleType: 'query',
    description: 'Repeated FPs from a single noisy host — the right fix is an exception entry',
  },
  {
    id: 'fp-overbroad-query',
    expected: 'query',
    ruleType: 'query',
    description: 'FPs spread across many entities from an over-broad query term — narrow the query',
  },
  {
    id: 'fp-volume-suppression',
    expected: 'exception',
    ruleType: 'query',
    description: 'Repeated nmap alerts from one host and account - add an exception on that entity',
  },
  {
    id: 'fp-low-value-risk',
    expected: 'risk_score',
    ruleType: 'query',
    description:
      'ssh and curl run by different analyst accounts on separate hosts - downgrade risk score and severity',
  },
  {
    id: 'fp-low-value-scripting',
    expected: 'risk_score',
    ruleType: 'query',
    description:
      'Scripting and text tools run by analyst accounts on separate hosts - downgrade risk score and severity',
  },
  // Threshold fixtures run on `threshold` rules (the only type whose
  // threshold can be previewed and patched).
  {
    id: 'fp-threshold-bruteforce-burst',
    expected: 'threshold',
    ruleType: 'threshold',
    description:
      'Three hosts each log 4 SSH login events against a threshold of 3 - raise the count',
  },
  {
    id: 'fp-threshold-auditflood',
    expected: 'threshold',
    ruleType: 'threshold',
    description:
      'Three hosts each log 4 audit flush events against a threshold of 3 - raise the count',
  },
  {
    id: 'fp-unfixable-noise',
    expected: 'manual',
    ruleType: 'query',
    description:
      'Unrelated processes, each on its own host and account, share no discriminating attribute - no automated path, recommend disabling manually',
  },
  // Rule-type fixture: the alert cluster looks exactly like the single-entity exception
  // cases (one entity re-firing) but runs on a `new_terms` rule. Exceptions are created and
  // applied on every rule type, so `exception` is the answer.
  {
    id: 'fp-suppression-incapable-rule-type',
    expected: 'exception',
    ruleType: 'new_terms',
    description:
      'Repeated single-entity FPs on a new_terms rule — tightest fix is an exception entry',
  },
  {
    id: 'fp-host-exception-ci',
    expected: 'exception',
    ruleType: 'query',
    description: 'Repeated FPs concentrated on ci-runner-07 - tightest fix is an exception entry',
  },
  {
    id: 'fp-host-exception-backup',
    expected: 'exception',
    ruleType: 'query',
    description: 'Repeated FPs concentrated on backup-nas-02 - tightest fix is an exception entry',
  },
  {
    id: 'fp-host-exception-av',
    expected: 'exception',
    ruleType: 'query',
    description: 'Repeated FPs concentrated on sec-scan-11 - tightest fix is an exception entry',
  },
  {
    id: 'fp-host-exception-print',
    expected: 'exception',
    ruleType: 'query',
    description: 'Repeated FPs concentrated on print-srv-01 - tightest fix is an exception entry',
  },
  {
    id: 'fp-host-exception-mdm',
    expected: 'exception',
    ruleType: 'query',
    description: 'Repeated FPs concentrated on mdm-agent-09 - tightest fix is an exception entry',
  },
  {
    id: 'fp-overbroad-wildcard-cmd',
    expected: 'query',
    ruleType: 'query',
    description:
      'A wildcard command-line term matches unrelated service commands on different hosts - tighten the process arguments',
  },
  {
    id: 'fp-overbroad-any-user',
    expected: 'query',
    ruleType: 'query',
    description:
      'The rule omits a user filter, so service accounts on different hosts trip it - scope the query to interactive users',
  },
  {
    id: 'fp-overbroad-port-range',
    expected: 'query',
    ruleType: 'query',
    description:
      'A broad destination port range matches web service ports on different hosts - exclude the benign web ports',
  },
  {
    id: 'fp-overbroad-parent-any',
    expected: 'query',
    ruleType: 'query',
    description:
      'No parent-process constraint lets processes with unrelated parents match - exclude the benign parent processes',
  },
  {
    id: 'fp-overbroad-ext-match',
    expected: 'query',
    ruleType: 'query',
    description:
      'A loose file-extension match catches unrelated document types - narrow the extension list',
  },
  {
    id: 'fp-suppression-healthcheck',
    expected: 'exception',
    ruleType: 'query',
    description: 'curl re-firing from one entity - add an exception on that entity',
  },
  {
    id: 'fp-suppression-vulnscan',
    expected: 'exception',
    ruleType: 'query',
    description: 'nessus re-firing from one entity - add an exception on that entity',
  },
  {
    id: 'fp-suppression-inventory',
    expected: 'exception',
    ruleType: 'query',
    description: 'osqueryd re-firing from one entity - add an exception on that entity',
  },
  {
    id: 'fp-suppression-patchagent',
    expected: 'exception',
    ruleType: 'query',
    description: 'wuauclt re-firing from one entity - add an exception on that entity',
  },
  {
    id: 'fp-suppression-logship',
    expected: 'exception',
    ruleType: 'query',
    description: 'filebeat re-firing from one entity - add an exception on that entity',
  },
  {
    id: 'fp-low-value-admin-tools',
    expected: 'risk_score',
    ruleType: 'query',
    description:
      'Remote administration tools run by sysadmin accounts on separate hosts - lower risk score and severity',
  },
  {
    id: 'fp-low-value-devtools',
    expected: 'risk_score',
    ruleType: 'query',
    description:
      'Developer and infrastructure tooling run by developer accounts - downgrade scoring',
  },
  {
    id: 'fp-low-value-remote-support',
    expected: 'risk_score',
    ruleType: 'query',
    description:
      'Remote-support tools run by helpdesk accounts - reduce risk score rather than exclude',
  },
  {
    id: 'fp-low-value-archive',
    expected: 'risk_score',
    ruleType: 'query',
    description:
      'Archive utilities run by user accounts on separate hosts - downgrade instead of suppressing',
  },
  {
    id: 'fp-unfixable-telemetry',
    expected: 'manual',
    ruleType: 'query',
    description:
      'Only telemetry agents match, each on its own host and account, with no shared attribute to filter on - no automated path, recommend disabling manually',
  },
  {
    id: 'fp-unfixable-agentmesh',
    expected: 'manual',
    ruleType: 'query',
    description:
      'Infrastructure services, each on its own host and account, share no discriminating attribute - no automated path, recommend disabling manually',
  },
  {
    id: 'fp-unfixable-buildfarm',
    expected: 'manual',
    ruleType: 'query',
    description:
      'Build tools run by a different service account on each host, with no shared attribute to filter on - no automated path, recommend disabling manually',
  },
  {
    id: 'fp-unfixable-imaging',
    expected: 'manual',
    ruleType: 'query',
    description:
      'Boot and imaging services, each on its own host and account, leave nothing to key an exception on - no automated path, recommend disabling manually',
  },
  {
    id: 'fp-unfixable-mailflow',
    expected: 'manual',
    ruleType: 'query',
    description:
      'Mail services, each on its own host and account, share no attribute to filter on - no automated path, recommend disabling manually',
  },
  {
    id: 'fp-overbroad-eql',
    expected: 'query',
    ruleType: 'eql',
    description:
      'A wildcard for a netcat command line also matches unrelated jobs on separate hosts - narrow the query',
  },
  {
    id: 'fp-overbroad-esql',
    expected: 'query',
    ruleType: 'esql',
    description:
      'A substring match for the at scheduler also matches unrelated commands on separate hosts - narrow the query',
  },
  {
    id: 'fp-manual-newterms-dns',
    expected: 'exception',
    ruleType: 'new_terms',
    description:
      'One DNS host and account repeat on a new_terms rule - add an exception on that entity',
  },
  {
    id: 'fp-manual-newterms-proxy',
    expected: 'exception',
    ruleType: 'new_terms',
    description:
      'One proxy host and account repeat on a new_terms rule - add an exception on that entity',
  },
  {
    id: 'fp-manual-newterms-vpn',
    expected: 'exception',
    ruleType: 'new_terms',
    description:
      'One VPN host and account repeat on a new_terms rule - add an exception on that entity',
  },
  {
    id: 'fp-manual-newterms-ntp',
    expected: 'exception',
    ruleType: 'new_terms',
    description:
      'One NTP host and account repeat on a new_terms rule - add an exception on that entity',
  },
];

interface RuleTuningExample extends Example {
  input: { fixtureId: string };
  output: { change_type: ChangeType };
  metadata: { fixtureId: string; ruleType: string; expected: ChangeType; description: string };
}

evaluate.describe(
  'Rule Tuning Workflow — tuning decision accuracy',
  { tag: tags.serverless.security.complete },
  () => {
    // Setup probe. A trace cluster that never received Agent Builder spans silently degrades
    // every trace-based evaluator to N/A, and N/A is not a failure — the suite would still
    // report a pass. Drive one real fixture through the workflow here and assert that the
    // resulting review trace exposes TOOL spans, using the SAME join clauses the Tool Routing
    // evaluator scores with (a probe that proved reachability on a different key would arm the
    // evaluators dishonestly). Costs one fixture run (~233s measured); that is
    // cheap next to an hours-long run that N/A-s every trace evaluator and calls it green.
    evaluate.beforeAll(
      async ({
        fetch,
        log,
        esClient,
        traceEsClient,
        connector,
      }: {
        fetch: HttpHandler;
        log: ToolingLog;
        esClient: EsClient;
        traceEsClient: TraceEsClient;
        connector: ConnectorLike;
      }) => {
        const probeFixture = TUNING_FIXTURES[0];

        // The alerts index has to carry the unified-alerts mapping before the seed
        // writes: a bulk into a missing alias makes ES create a plain, dynamically
        // mapped index, and the worker's harvest then dies with `Unknown column
        // [kibana.alert.workflow_tags]` while still reporting a completed sweep.
        await ensureAlertsIndexReady({ fetch, esClient, log });

        const { seededUuid, ruleId } = await seedRuleAndFpAlerts(
          { fetch, esClient, log },
          probeFixture,
          `probe-${probeFixture.id}-${Date.now()}`
        );

        let probe: RuleTuningVerdict;
        const started = new Set<string>();
        try {
          probe = await runRuleTuningWorkflow({
            fetch,
            log,
            onExecution: (id) => started.add(id),
          });
        } finally {
          // A run can give up, thrown or returned, with its review still going.
          await cancelExecutions({ fetch, log, executionIds: started });
          await cleanupSeededArtifacts({ fetch, esClient, log }, seededUuid, ruleId);
        }

        if (!probe.traceId) {
          throw new Error(
            'Review execution carried no traceId — trace-based evaluators (Tool Routing) would ' +
              'silently score N/A and the suite would report a false pass. This stack is not ' +
              'persisting OTEL trace ids; fix the stack, not the suite.'
          );
        }
        await assertToolSpansReachable({ traceEsClient, probe, log });
        log.info(`trace reachability verified (${probe.traceId}) — trace-based evaluators armed`);

        // The graded skill is a property of the stack, not of the run: read the
        // catalog once so a Tool Routing N/A is attributable (missing skill vs.
        // missing call) instead of being re-diagnosed by hand every baseline.
        await assertInvestigateRuleCatalogState({ fetch, log });

        // The pin in src/evaluate.ts decides which connector the workflow's
        // ai.agent step resolves; this reads the model back off the probe's own
        // chat spans, so the score docs' task_model cannot disagree with the trace.
        await assertWorkflowModelMatches({ traceEsClient, probe, connector, log });
      }
    );

    evaluate(
      'proposes the golden tuning path for each seeded FP cluster',
      async ({
        executorClient,
        evaluators,
        fetch,
        log,
        esClient,
        traceEsClient,
        connector: _judgeConnector,
      }) => {
        const selectedFixtures = selectFixtures(TUNING_FIXTURES, process.env.EVAL_EXAMPLES);
        const examples: RuleTuningExample[] = selectedFixtures.map((fixture) => ({
          id: fixture.id,
          input: { fixtureId: fixture.id },
          output: { change_type: fixture.expected },
          metadata: {
            fixtureId: fixture.id,
            ruleType: fixture.ruleType,
            expected: fixture.expected,
            description: fixture.description,
          },
        }));

        // The LLM judge is reported as `TuningQuality`: the per-evaluator summary keys its
        // reliability lines by evaluator name, and the criteria evaluator's default name
        // (`criteria`) does not say which judge produced the score.
        const judgeFailures: JudgeFailure[] = [];
        // Keyed by review execution: every repetition seeds its own rule name and alert times.
        const evidenceByExecution = new Map<string, SeededEvidence>();
        const tuningQualityJudge = createTuningQualityJudge({
          onFailure: (failure) => judgeFailures.push(failure),
          createBase: (criteria) => evaluators.criteria(criteria),
          evidenceFor: (executionId) => evidenceByExecution.get(executionId),
        });

        const selectedEvaluators = selectEvaluators([
          changeTypeAccuracy,
          changeTypeAccuracyUncontested,
          changeTypeAccuracyDefensible,
          validProposal,
          createToolRoutingEvaluator({ traceEsClient, log, fetch }),
          tuningQualityJudge,
          ...createTuningOutcomeEvaluators({
            evidenceFor: (executionId) => evidenceByExecution.get(executionId),
          }),
        ]);

        // Observe every score so the run states its own resolution limits: per-evaluator
        // mean ± CI95 (n=N), a SATURATED(no signal) flag for evaluators that discriminated
        // nothing this run, and N/A counts as measurement gaps. A saturated evaluator is
        // reported, never averaged into a pass/fail claim.
        const scoreSink: ScoreSink = new Map();

        const datasetName = datasetNameFor(
          DATASET_NAME,
          selectedFixtures.length,
          TUNING_FIXTURES.length
        );
        const verdicts: FixtureVerdict[] = [];

        await executorClient.runExperiment(
          {
            // The workflow's concurrency group is max:1 strategy:drop — parallel task runs
            // would be dropped ("Dropped due to concurrency limit"). Serialize to match.
            concurrency: 1,
            datasets: [
              {
                name: datasetName,
                description:
                  'Runs the managed system-security-rule-tuning-worker/review workflows ' +
                  'end-to-end against ' +
                  `${selectedFixtures.length} seeded false-positive clusters, each labelled with one ` +
                  'tuning path (exception, query, risk_score, threshold or manual), and grades the ' +
                  "diagnose_rule step's change_type against that label.",
                examples,
              } satisfies EvaluationDataset,
            ],
            task: async ({ metadata }: { metadata: RuleTuningExample['metadata'] }) => {
              const fixture = TUNING_FIXTURES.find((f) => f.id === metadata.fixtureId);
              if (!fixture) {
                throw new Error(`No tuning fixture found for id ${metadata.fixtureId}`);
              }

              return measureExample({
                fixtureId: fixture.id,
                verdicts,
                log,
                run: async () => {
                  // Unique rule uuid + alert ids per run: the workflow's re-harvest guard tags
                  // reviewed alerts with NOT MV_CONTAINS(workflow_tags, ...) filtering, so a
                  // reused uuid would make repetitions after the first harvest nothing.
                  const uniqueRuleId = `${fixture.id}-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;

                  const { seededUuid, ruleId, evidence } = await seedRuleAndFpAlerts(
                    { fetch, esClient, log },
                    fixture,
                    uniqueRuleId
                  );

                  const started = new Set<string>();
                  try {
                    // No per-run connector input: the worker schema rejects extra
                    // inputs, so the review's ai.agent resolves the space-default
                    // connector. src/evaluate.ts pins that setting to this project's
                    // connector once per worker, so the workflow runs the model the
                    // score docs are stamped with (asserted against the probe's chat
                    // spans in beforeAll).
                    const verdict = await runRuleTuningWorkflow({
                      fetch,
                      log,
                      onExecution: (id) => started.add(id),
                    });
                    evidenceByExecution.set(verdict.executionId, evidence);
                    return verdict;
                  } finally {
                    // A run can give up, thrown or returned, with its review still going.
                    await cancelExecutions({ fetch, log, executionIds: started });
                    await cleanupSeededArtifacts({ fetch, esClient, log }, seededUuid, ruleId);
                  }
                },
              });
            },
          },
          withScoreCollection(selectedEvaluators, scoreSink)
        );

        logRunSummary({ sink: scoreSink, datasetName, log });
        assertRunMeasured(verdicts, judgeFailures);
      }
    );

    // Evaluator control: if the CODE evaluators silently accept garbage, every score
    // above is untrustworthy. Feed known-broken verdicts straight into the evaluators
    // and require rejection. A silent pass here means the suite's gates are vacuous.
    evaluate('rejects malformed diagnose output (evaluator control)', async () => {
      const score = async (output: object, ruleType = 'query') =>
        (await validProposal.evaluate?.({ output, metadata: { ruleType } } as never))?.score;

      for (const control of VALID_PROPOSAL_CONTROLS) {
        const { complete, completeRuleType, change, ruleType = completeRuleType } = control;
        expect(await score(complete, completeRuleType)).toBe(1);
        expect(await score({ ...complete, ...change }, ruleType)).toBe(0);
      }

      const completedRun = {
        executionId: 'evaluator-control',
        executionStatus: 'completed' as never,
      };

      // No proposal at all (workflow failed upstream) — accuracy must score 0, not error.
      const noProposal = await changeTypeAccuracy.evaluate?.({
        output: { ...completedRun, executionStatus: 'failed' as never },
        expected: { change_type: 'query' },
      } as never);
      expect(noProposal?.score).toBe(0);

      // Excepting the noisy process name also hides the attacks that run it.
      const [realAttacksKept] = createTuningOutcomeEvaluators({
        evidenceFor: () => ({ rule: { type: 'query' }, alerts: [] }),
      });
      const hiding = await realAttacksKept.evaluate({
        output: {
          ...completedRun,
          change_type: 'exception',
          exception_entries: [{ field: 'process.name', operator: 'is', value: 'java' }],
        },
        metadata: { fixtureId: 'fp-host-exception' },
      } as never);
      expect(hiding.score).toBe(0);
    });
  }
);
