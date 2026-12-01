/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StrategyHealth } from './health';

/** An alerting rule the engine manages for a strategy. */
export interface StrategyRule {
  id: string;
  name: string;
  enabled: boolean;
  /** The source the rule watches, when it watches one. */
  source_id: string | null;
}

/** A registered strategy: what it is, the rules it owns and how it is doing in the space. */
export interface StrategyOverview {
  id: string;
  name: string;
  description: string;
  cadence_minutes: number;
  settle_minutes: number;
  /** `null` when the rules could not be read; the response's `rules_unavailable_reason` says why. */
  rules: StrategyRule[] | null;
  health: StrategyHealth;
}

/**
 * Why no strategy lists its rules: the space has no detection service account to read them as
 * (`not_set_up`), or reading them as that account failed (`unavailable`).
 */
export type RulesUnavailableReason = 'not_set_up' | 'unavailable';

/** Response of `GET /internal/nightshift/detection/strategies`. */
export interface StrategiesResponse {
  rules_unavailable_reason?: RulesUnavailableReason;
  strategies: StrategyOverview[];
}
