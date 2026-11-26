/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StrategyHealth } from '../../../common/health';
import type { StrategiesResponse, StrategyRule } from '../../../common/strategies';
import type { ManagedRule } from '../../lib/rules/managed_rule_reader';
import { getOwningStrategy, getWatchedSource } from '../../lib/rules/rule_identity';
import type { DetectionStrategyDescriptor } from '../../lib/strategies/types';

/**
 * Every registered strategy with the rules it owns and its health. `rules` is `null` when the space
 * is not set up, so a strategy without rules reads differently from one whose rules are unknown.
 */
export const toStrategiesResponse = ({
  descriptors,
  health,
  rules,
}: {
  descriptors: DetectionStrategyDescriptor[];
  /** One entry per descriptor, as `computeHealth` returns them. */
  health: StrategyHealth[];
  rules: ManagedRule[] | null;
}): StrategiesResponse => {
  const healthById = new Map(health.map((entry) => [entry.id, entry]));
  const rulesByStrategy = new Map<string, StrategyRule[]>();
  rules?.forEach(({ id, name, enabled, tags }) => {
    const strategy = getOwningStrategy(tags);
    if (strategy === undefined) {
      return;
    }
    const owned = rulesByStrategy.get(strategy) ?? [];
    owned.push({ id, name, enabled, source_id: getWatchedSource(tags) ?? null });
    rulesByStrategy.set(strategy, owned);
  });

  return {
    ...(rules === null ? { rules_unavailable_reason: 'not_set_up' as const } : {}),
    strategies: descriptors.map(
      ({
        id,
        name,
        description,
        cadence_minutes: cadenceMinutes,
        settle_minutes: settleMinutes,
      }) => {
        const strategyHealth = healthById.get(id);
        // Both come from the same catalog; a gap is a bug, not a strategy to leave out.
        if (strategyHealth === undefined) {
          throw new Error(`No health was computed for strategy [${id}]`);
        }
        return {
          id,
          name,
          description,
          cadence_minutes: cadenceMinutes,
          settle_minutes: settleMinutes,
          rules: rules === null ? null : rulesByStrategy.get(id) ?? [],
          health: strategyHealth,
        };
      }
    ),
  };
};
