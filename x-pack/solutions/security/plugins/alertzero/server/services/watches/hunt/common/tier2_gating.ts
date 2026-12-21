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
 * Whether Tier 2 sits this run out before any target is chosen, and why. `never` always skips.
 * When Tier 1 searched nothing, `always` and any run with Tier 2 input (report text, vendor or
 * product) still run Tier 2, since there is nothing to gate on; otherwise `no_searchable_input`.
 * `on_hits` without a confirmed hit is `no_environment_hits`. `no_tier2_targets` is decided
 * later, once the targets exist.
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
  // Confirmed hits only: a match outside the window must not burn a Tier 2 run.
  if (tier2When === 'on_hits' && !tier1.has_confirmed_hit) {
    return 'no_environment_hits';
  }
  return null;
};
