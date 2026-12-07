/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/*
 * The gate between the change-point detections (noisy, frequent) and the discovery agent. Its one
 * question, per detection: has anything changed since someone last looked, so that the agent must
 * reprocess it? A detection is skipped when the live event its rule belongs to still holds, and goes
 * to the agent otherwise, with the reason. It judges nothing about whether the rate is unusual and
 * measures nothing for the agent: that is the agent's grounding.
 *
 * "Someone last looked" is the later of the live event's verdict time and the agent's last review of
 * the rule. The decisions apply in this order (`decideRow`, `reconcileSkip`):
 * 1. a row beyond `MAX_CLASSIFIED_ROWS` goes to the agent as `over_cap`;
 * 2. a flaky rule in no live event goes to the agent as `flaky_probe`;
 * 3. the live events and whether the rule's query returns rows now classify the rule
 *    (`classifyDetection`; the rule recorded a breach in its last two runs, or it did not): the stored
 *    verdict is contradicted (`state_changed`), the rule is in no live event (`not_live_member`), or a
 *    member has no verdict (`unjudged_member`);
 * 4. a verdict and a review both older than `max_skip_age_hours` go to the agent as `series_too_old`
 *    (a review counts when the detection fired after it);
 * 5. a skip needs a live event to rest on (`not_live_member`) and no rule joining it (`member_joining`);
 * 6. a held-back row (flaky-rule gate) is decided like any other, or stays pending and is never read;
 * 7. a run whose rows go to the agent only for `series_too_old`, `member_joining`, `flaky_probe` or
 *    `unjudged_member` calls no agent: they stay pending until a run has a detection that shows a
 *    change (any other reason, or a row the gate could not read), or one has waited
 *    `review_fresh_minutes`;
 * 8. at most `batch_max` rows go to the agent, those that show a change (or have waited out the hold)
 *    before those that still wait; the rest stay pending. `get_detections` returns up to `MAX_CLASSIFIED_ROWS`, so waiting rows never
 *    take a slot from a change, whatever the batch limit.
 *
 * Whether the rule's query returns rows is read from the breaches the rule itself recorded in
 * `.rule-events`, not by running the query again. The rule writes nothing on a quiet run, so a rule
 * with no recent breach reads as matching nothing; a failed read sends the rows to the agent unjudged, up to `batch_max`.
 */

import type { Logger } from '@kbn/core/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { RuleEventsClient } from '../lib/significant_events/events/rule_events_client';
import { classifyBatch } from './classify_batch';
import { classifyDetectionsStepCommonDefinition } from '../../common/workflows/steps/classify_detections';
import { failOpen } from './classify_output';

const SECOND_MS = 1_000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** The gate before the discovery agent: see the comment at the top of this file. */
export const classifyDetectionsStepDefinition = ({ logger }: { logger: Logger }) =>
  createServerStepDefinition({
    ...classifyDetectionsStepCommonDefinition,
    handler: async (context) => {
      const {
        rows = [],
        columns,
        max_skip_age_hours: maxSkipAgeHours,
        live_lookback_days: liveLookbackDays,
        review_fresh_minutes: reviewFreshMinutes,
        batch_max: batchMax,
      } = context.input;
      const esClient = context.contextManager.getScopedEsClient();
      const { workflow } = context.contextManager.getContext();
      const ruleEventsClient = new RuleEventsClient({ esClient, space: workflow.spaceId });

      const now = Date.now();
      const output = await classifyBatch({
        rows,
        columns,
        maxSkipAgeMs: maxSkipAgeHours * HOUR_MS,
        now,
        reviewFreshMs: reviewFreshMinutes * MINUTE_MS,
        batchMax,
        // A live event stays a member while it has a version inside the lookback: `series_too_old`
        // decides whether the last look at it still stands.
        findLiveMemberships: (ruleUuids) =>
          ruleEventsClient.findLiveMemberships({
            ruleUuids,
            lookback: new Date(now - liveLookbackDays * DAY_MS).toISOString(),
          }),
        findRecentBreaches: (ruleUuids, from) =>
          ruleEventsClient.findLatestBreachedSignals({ ruleUuids, from }),
      }).catch((error: unknown) => {
        const reason = error instanceof Error ? error.message : String(error);
        logger.error(`classifyDetections failed, sending the rows on unjudged: ${reason}`);
        return failOpen({ rows, columns, batchMax });
      });

      logger.info(
        `classifyDetections ${JSON.stringify({
          detections: output.skipped_count + output.needs_agent_count,
          skipped: output.skipped_count,
          held_back: output.held_back_count,
          held_reasons: output.held_reason_counts,
          failed: output.failed,
          needs_agent: output.needs_agent_count,
          reasons: output.reason_counts,
          flaky_live: output.flaky_live_reason_counts,
          // Rules whose live verdict the gate can no longer check: no breach was recorded, so
          // reading a quiet or stopped rule as matching nothing is what decided them.
          no_breach_state_changed: output.batch.filter(
            ({ classifier }) =>
              classifier?.reason === 'state_changed' &&
              classifier.rule_breached === false &&
              classifier.live_events?.some(({ stored_verdict: verdict }) => verdict === 'confirms')
          ).length,
          // The same read in the other direction: a healthy verdict left unreached for want of a
          // breach, so a stopped rule looks healthy. Skips keep the rule out of `batch`.
          no_breach_still_healthy: output.skips.filter(
            ({ skip }) =>
              skip.reason === 'still_healthy' &&
              skip.rule_breached === false &&
              skip.stored_verdict === 'refutes'
          ).length,
        })}`
      );
      return { output };
    },
  });
