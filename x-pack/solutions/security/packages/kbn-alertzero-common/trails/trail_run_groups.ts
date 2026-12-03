/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TrailListItem } from './trail_types';

/** The groups the trails list sorts a triage run into, in display order. */
export const TRAIL_RUN_GROUPS = ['true_positive', 'false_positive', 'other'] as const;
export type TrailRunGroup = (typeof TRAIL_RUN_GROUPS)[number];

type VerdictCounts = TrailListItem['verdictCounts'] | undefined;

/**
 * The groups a run belongs to, in `TRAIL_RUN_GROUPS` order: a run is in every group it has alerts in,
 * and in `other` when it has none of the other two or its counts are unknown; never empty.
 */
export const getTrailRunGroups = (verdictCounts: VerdictCounts): TrailRunGroup[] => {
  const {
    true_positive: truePositive = 0,
    false_positive: falsePositive = 0,
    inconclusive = 0,
    no_verdict: noVerdict = 0,
  } = verdictCounts ?? {};
  const groups: TrailRunGroup[] = [];

  if (truePositive > 0) groups.push('true_positive');
  if (falsePositive > 0) groups.push('false_positive');
  if (inconclusive > 0 || noVerdict > 0 || groups.length === 0) groups.push('other');

  return groups;
};

/** The number of a run's alerts in a group; undefined when the run's counts are unknown. */
export const getTrailRunGroupAlertCount = (
  verdictCounts: VerdictCounts,
  group: TrailRunGroup
): number | undefined => {
  if (!verdictCounts) return undefined;

  const {
    true_positive: truePositive = 0,
    false_positive: falsePositive = 0,
    inconclusive = 0,
    no_verdict: noVerdict = 0,
  } = verdictCounts;

  if (group === 'true_positive') return truePositive;
  if (group === 'false_positive') return falsePositive;

  return inconclusive + noVerdict;
};
