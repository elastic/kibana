/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HuntForThreatResult } from '@kbn/alertzero-common';
import { MAX_HUNT_REPORT_TEXT_CHARS } from './load_report_context';
import { tier1SearchedEnvironment } from './searched_environment';

/** Clamps report text to the Tier 2 contract: report-loaded `body_text` has no bound of its own. */
export const clampHuntReportText = (value: string | undefined): string | undefined => {
  if (value === undefined || value.length === 0) return undefined;
  return value.length > MAX_HUNT_REPORT_TEXT_CHARS
    ? value.slice(0, MAX_HUNT_REPORT_TEXT_CHARS)
    : value;
};

/**
 * Whether Tier 2 sits this run out before any target is chosen, and why. Checked in order:
 *
 * 1. `never` always wins: `configured_never`.
 * 2. Tier 1 searched no indicator and matched nothing (a technique-id lookup on alert fields
 *    does not count, see `tier1SearchedEnvironment`): `always` runs Tier 2;
 *    `on_hits` runs it too when the run has Tier 2 input (report text, or a vendor or
 *    product from the report), because `on_hits` means "skip Tier 2 when Tier 1 ran
 *    clean" and Tier 1 never ran, so there is nothing to gate on. A real KEV report
 *    carries no IOCs and no techniques, only a vulnerability and text; without this rule
 *    it retired after a run that issued no query. Only a run with nothing for Tier 2
 *    either returns `no_searchable_input`.
 * 3. `on_hits` with no confirmed hit: `no_environment_hits`.
 *
 * `no_tier2_targets` is decided later, once the targets exist: it needs Tier 1's hits and,
 * as a fallback, the model, and neither belongs in a run that is skipped here.
 */
export const decideTier2Skip = ({
  tier2When,
  tier1,
  hasTier2Input,
}: {
  tier2When: 'on_hits' | 'always' | 'never';
  tier1: HuntForThreatResult;
  /** True when the run has report text, or a vendor or product from the report context. */
  hasTier2Input: boolean;
}): 'configured_never' | 'no_searchable_input' | 'no_environment_hits' | null => {
  if (tier2When === 'never') return 'configured_never';
  if (!tier1SearchedEnvironment(tier1)) {
    if (tier2When === 'always' || hasTier2Input) return null;
    return 'no_searchable_input';
  }
  // Gate on the confirmed hit bar, not merely `environment_hits_found`: a match outside
  // the window never sets it and must not burn a Tier 2 run.
  if (tier2When === 'on_hits' && !tier1.has_confirmed_hit) {
    return 'no_environment_hits';
  }
  return null;
};
