/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/evals';
import { type ToolingLog } from '@kbn/tooling-log';
import type { KbnClient } from '@kbn/test';
import { evaluate } from '../src/seeded_recall/evaluate';
import { buildLabels } from '../src/seeded_recall/datasets/labels';
import { loadManifest, loadSamples } from '../src/seeded_recall/fixtures/load_corpus';
import { buildReportSpecs, PAYLOAD_HASHES } from '../src/seeded_recall/fixtures/report_documents';
import {
  HUNT_REPORTS_PER_PHASE,
  corpusGateAlertsDeltaMustBeZero,
  corpusGateWait,
  phaseOrder,
} from '../src/seeded_recall/harness/phases';
import { HUNT_WATCH_CHAINS_ENV, selectChains } from '../src/seeded_recall/harness/select_chains';
import { sleep, spacePath } from '../src/kibana_api';
import { alertsIndexForSpace, huntWatchSpaceId } from '../src/seeded_recall/harness/space';
import {
  PhaseSeeder,
  type PhaseBuckets,
  ownedSeededIds,
} from '../src/seeded_recall/harness/seeder';
import {
  assertEveryHuntMeasured,
  buildExamples,
  c3aFailure,
  c3bHolds,
  cellKey,
  leakAuditFailures,
  missingOutputReason,
  toInvalidRecord,
  toRunRecord,
  type ControlFailure,
} from '../src/seeded_recall/harness/examples';
import { createCleanValidityEvaluator } from '../src/seeded_recall/evaluators/clean_validity';
import {
  createSeededHitRecallTier1Evaluator,
  createSeededHitRecallTier2Evaluator,
  createUntiedMatchOnCleanDataEvaluator,
  createUntiedMatchRecallEvaluator,
  createFalseHitRateEvaluator,
} from '../src/seeded_recall/evaluators/recall_false_hits';
import type { HuntRunRecord } from '../src/seeded_recall/evaluators/run_record';
import type { Phase } from '../src/seeded_recall/types';

const GREP_TITLE =
  'hunt watch seeded-recall sweep runs E0, E+ and E- through the production Worker';

const SPACE_ID = huntWatchSpaceId();
const ALERTS_INDEX = alertsIndexForSpace(SPACE_ID);

const DETECTION_ENGINE_RULES_FIND = '/api/detection_engine/rules/_find';

interface DetectionRule {
  enabled: boolean;
  interval?: string;
}

/**
 * Reads the enabled detection rules of the eval space through the detection
 * engine `_find` route and sleeps one interval of the slowest one, so the C1
 * count below sees every alert a rule scheduled around the E0 bulk writes.
 * The interval selection is `corpusGateWait` (pure, unit-tested).
 */
const corpusGateWaitOneRuleInterval = async (
  kbnClient: KbnClient,
  log: ToolingLog
): Promise<void> => {
  const {
    data: { data: rules },
  } = await kbnClient.request<{ data: DetectionRule[] }>({
    path: spacePath(SPACE_ID, DETECTION_ENGINE_RULES_FIND),
    method: 'GET',
    query: { filter: 'alert.attributes.enabled: true', per_page: 10000 },
  });
  const intervals = (rules ?? []).filter((rule) => rule.enabled).map((rule) => rule.interval ?? '');
  const { ms, reason } = corpusGateWait(intervals);
  if (ms === 0) {
    log.info(`[hunt-watch] C1 wait skipped: ${reason}`);
    return;
  }
  log.info(`[hunt-watch] C1 wait ${Math.round(ms / 1000)}s before counting alerts: ${reason}`);
  await sleep(ms);
};

/**
 * The live Hunt Watch sweep. One stack per (model, rep). Per phase the seeded
 * indices are reset and that phase's environment is bulk-indexed with the
 * label-space `_id`s (E0 = base environment, E+ = E0 + positive docs, E- =
 * E0 + negative twins); reports are then ingested through the production route
 * with fresh ES-minted ids, the Worker is triggered manually with reportIds
 * (batches of 10, serialized — its concurrency is drop/max 1), and each
 * hunt's coordinator result is read from the completed `read_hunt_result`
 * step of the child execution. M1 (T1 and T2 separately), M2 FalseHitRate
 * and M3 CleanValidity are CODE evaluators; no LLM judge is in the gate.
 *
 * The model under test drives the hunt: the `modelSettingsForHuntWatch` auto
 * fixture pins both alertzero inference tiers (Efficient and Frontier) and the
 * Cyber domain models row to the connector under test, so every model call in a
 * hunt resolves to it while "default AI connector only" is off. The Worker passes
 * tier2_when='always' (HUNT_WORKER_DEFAULTS).
 *
 * INVALID cells: the experiment always has METRICS_EXAMPLE_COUNT examples, or
 * reports x phases when HUNT_WATCH_CHAINS limits the sweep to some chains. A
 * report with no coordinator output, a per-batch candidates violation, or a
 * failed C1/C2/C3a control makes the affected cells INVALID — every evaluator
 * returns score null for them — and never shrinks the denominator.
 */
evaluate(
  GREP_TITLE,
  // Both targets: CI schedules the stateful/classic run and the
  // serverless/security-complete run from these tags (see
  // kbn-scout's getServerRunFlagsFromTags); locally `--scout-arch` picks one.
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  async ({ executorClient, huntWatchClient, esClient, kbnClient, log, repetitions }) => {
    // The sweep runs in this Playwright task once; runExperiment's task only
    // replays the recorded outputs. Repeating it would re-publish one sweep as
    // independent measurements, so anything but 1 is a misconfiguration.
    if (repetitions !== 1) {
      throw new Error(
        `hunt_watch requires repetitions=1 (got ${repetitions}): the sweep is recorded once and replayed by the experiment task, so extra repetitions cannot rerun the hunt`
      );
    }
    const manifest = loadManifest();
    const samples = loadSamples();
    const labels = buildLabels({ manifest, samples });
    const allSpecs = buildReportSpecs(manifest, samples, 'A');
    const phaseList = phaseOrder();
    const seeder = new PhaseSeeder(esClient, samples);

    if (allSpecs.length !== HUNT_REPORTS_PER_PHASE) {
      throw new Error(
        `report plan has ${allSpecs.length} reports, expected ${HUNT_REPORTS_PER_PHASE}`
      );
    }
    const { specs, chains } = selectChains(allSpecs, process.env[HUNT_WATCH_CHAINS_ENV]);
    const exampleCount = specs.length * phaseList.length;
    if (chains) {
      log.warning(
        `[hunt-watch] ${HUNT_WATCH_CHAINS_ENV} limits this sweep to ${chains.join(
          ', '
        )}: ${exampleCount} hunts, no decoys. Do not compare it with a full sweep.`
      );
    }

    // Everything this run seeds or ingests is removed in `finally`, so a reused
    // stack is not left with seeded docs, TI indicator fixtures or 57 reports
    // (reset() otherwise only runs at the start of the next seed()).
    const ingestedReportIds: string[] = [];
    try {
      const records: HuntRunRecord[] = [];
      const failures: ControlFailure[] = [];
      const buckets = {} as Record<Phase, PhaseBuckets>;

      // Baseline for the relative C1 gate, captured before anything the suite
      // controls touches the stack: a shared endpoint may already hold alerts
      // (golden had 233), and only the delta E0 produces invalidates the run.
      const alertsBefore = (await esClient.count({ index: ALERTS_INDEX, ignore_unavailable: true }))
        .count;
      log.info(`[hunt-watch] space ${SPACE_ID}: ${alertsBefore} pre-existing alerts`);

      // Phases run in a fixed order (design v3 §4): E0, then E+, then E-.
      for (const phase of phaseList) {
        log.info(`[hunt-watch] phase ${phase}: seeding environment`);
        const plan = await seeder.seed(phase);
        buckets[phase] = plan.buckets;
        log.info(`[hunt-watch] phase ${phase}: seeded ${plan.docs.length} docs`);

        if (phase === 'E0') {
          // C1 (corpus gate): the clean environment must not add alerts relative
          // to the pre-run baseline (shared endpoints may hold pre-existing ones).
          // Counted once, after waiting one interval of the slowest enabled
          // detection rule (see corpusGateWait): a rule scheduled just before
          // the bulk may still be about to write the alerts E0 triggers.
          await corpusGateWaitOneRuleInterval(kbnClient, log);
          const counted = await esClient.count({ index: ALERTS_INDEX, ignore_unavailable: true });
          const c1 = corpusGateAlertsDeltaMustBeZero(alertsBefore, counted.count);
          if (c1) {
            failures.push({
              control: c1.control,
              detail: c1.detail,
              cells: specs.map((s) => cellKey('E0', s.runKey)),
            });
          }
        }

        log.info(`[hunt-watch] phase ${phase}: ingesting ${specs.length} reports`);
        const reportIds: string[] = [];
        for (const spec of specs) {
          const { reportId } = await huntWatchClient.ingestThreatReport(spec.document);
          log.info(`[hunt-watch] ${phase} ${spec.runKey} -> report ${reportId}`);
          reportIds.push(reportId);
          ingestedReportIds.push(reportId);
        }

        const { runs, conversationIds, invalidBatches, sweepStatusByReport, failureByReport } =
          await huntWatchClient.runHunts(reportIds, {
            onCandidates: (batch, response) => {
              if (response.ids.length !== batch.length || response.skipped.length > 0) {
                log.error(
                  `[hunt-watch] ${phase} per-batch candidates violation: ids=${
                    response.ids.length
                  }/${batch.length} skipped=${JSON.stringify(response.skipped)}`
                );
              }
            },
          });

        // Per-batch route assertion (design v6 §4a): a violation invalidates the batch's cells.
        const batchOf = new Map<string, (typeof invalidBatches)[number]>();
        for (const violation of invalidBatches) {
          for (const id of violation.batch) batchOf.set(id, violation);
          failures.push({
            control: 'per-batch-candidates',
            detail: `phase ${phase}: ids ${violation.response.ids.length}/${
              violation.batch.length
            }, skipped ${JSON.stringify(violation.response.skipped)}`,
            cells: violation.batch.map((id) => cellKey(phase, specs[reportIds.indexOf(id)].runKey)),
          });
        }

        specs.forEach((spec, i) => {
          const reportId = reportIds[i];
          const run = runs.get(reportId);
          const conversationId = conversationIds.get(reportId);
          const failure = failureByReport.get(reportId);
          if (run) {
            records.push(toRunRecord(spec, phase, reportId, run, conversationId));
          } else if (failure !== undefined) {
            records.push(toInvalidRecord(spec, phase, reportId, failure));
          } else if (batchOf.has(reportId)) {
            records.push(toInvalidRecord(spec, phase, reportId, 'per-batch candidates violation'));
          } else {
            records.push(
              toInvalidRecord(
                spec,
                phase,
                reportId,
                missingOutputReason(reportId, sweepStatusByReport.get(reportId)),
                conversationId
              )
            );
          }
        });
      }

      // C2 (leak audit): R-beh report text must carry no token that appears in the E+ positives.
      const positiveDocs = Object.values(samples).flatMap((s) =>
        (s.positive?.docs ?? []).map((d) => d.doc)
      );
      failures.push(
        ...leakAuditFailures(specs, positiveDocs, phaseList, [
          ...manifest.sinkhole_zones,
          PAYLOAD_HASHES.md5,
          PAYLOAD_HASHES.sha256,
        ])
      );

      // C3a (infra, E+) invalidates its cells; C3b (detection) is reported separately.
      const c3a = c3aFailure(records);
      if (c3a) failures.push(c3a);
      const c3b = c3bHolds(records);

      const examples = buildExamples({
        records,
        labels,
        buckets,
        failures,
        c3b,
        expectedCount: exampleCount,
        ownedIds: new Set(ownedSeededIds(samples)),
      });

      await executorClient.runExperiment(
        {
          name: 'hunt_watch: seeded-recall sweep',
          datasets: [
            {
              // A limited sweep gets its own dataset, so it never replaces the full one.
              name: chains
                ? `hunt_watch: seeded-recall (${chains.join(', ')})`
                : 'hunt_watch: seeded-recall',
              description: `ad2-v1 seeded-recall corpus. CODE-scored: M1 seeded-hit recall (T1/T2 separate), M2 false-hit rate, M3 clean validity (E0 only), untied behaviour matches (scored apart from hits). Always ${exampleCount} examples; INVALID cells score null.`,
              examples,
            },
          ],
          metadata: {
            grep_title: GREP_TITLE,
            phases: phaseList,
            control_failures: failures.map(({ control, detail }) => ({ control, detail })),
            c3b,
            corpus_version: 'ad2-v1',
            ...(chains && { chains }),
          },
          task: async ({ output }) => output as HuntRunRecord,
        },
        [
          createSeededHitRecallTier1Evaluator(),
          createSeededHitRecallTier2Evaluator(),
          createFalseHitRateEvaluator(),
          createCleanValidityEvaluator(),
          createUntiedMatchRecallEvaluator(),
          createUntiedMatchOnCleanDataEvaluator(),
        ]
      );
      assertEveryHuntMeasured(examples);
    } finally {
      // Separate attempts: a failed report delete must not skip the seeded-data reset.
      try {
        await huntWatchClient.deleteReports(ingestedReportIds);
      } catch (e) {
        log.warning(`[hunt-watch] cleanup of ingested reports failed: ${String(e)}`);
      }
      try {
        await seeder.reset();
      } catch (e) {
        log.warning(`[hunt-watch] reset of seeded data failed: ${String(e)}`);
      }
    }
  }
);
