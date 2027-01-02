/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import fs from 'fs';
import { QUEUE_KINDS } from './replay_types';
import type { Arrival, QueueKind, Severity } from './replay_types';

export interface ProfileRule {
  id: string;
  kind: QueueKind;
  severity: Severity;
  riskScore: number;
  weight: number;
}

export interface LoadProfile {
  name: string;
  hours: number;
  alertsPerHour: number;
  attackAlertShare: Record<QueueKind, number>;
  meanKeySize: number;
  keySizeSigma: number;
  sameWindow: number;
  sameHour: number;
  burstSize: number;
  burstCount: number;
  kindShares: Record<QueueKind, number>;
  rules: ProfileRule[];
}

const isShare = (value: number): boolean => Number.isFinite(value) && value >= 0 && value <= 1;

export const validateProfile = (profile: LoadProfile): LoadProfile => {
  const problems: string[] = [];
  if (!(profile.hours > 0)) problems.push('hours must be above 0');
  if (!(profile.alertsPerHour > 0)) problems.push('alertsPerHour must be above 0');
  if (!(profile.meanKeySize >= 1)) problems.push('meanKeySize must be 1 or more');
  for (const [name, value] of [
    ...QUEUE_KINDS.map(
      (kind) => [`attackAlertShare.${kind}`, profile.attackAlertShare[kind]] as const
    ),
    ['sameWindow', profile.sameWindow],
    ['sameHour', profile.sameHour],
  ] as const) {
    if (!isShare(value)) problems.push(`${name} must be between 0 and 1`);
  }
  if (profile.sameWindow + profile.sameHour > 1)
    problems.push('sameWindow + sameHour must not exceed 1');
  const shareSum = QUEUE_KINDS.reduce((sum, kind) => sum + (profile.kindShares[kind] ?? 0), 0);
  if (Math.abs(shareSum - 1) > 0.001)
    problems.push(`kindShares must sum to 1, got ${shareSum.toFixed(3)}`);
  for (const kind of QUEUE_KINDS) {
    const wanted = (profile.kindShares[kind] ?? 0) > 0 && kind !== 'cloud';
    if (wanted && !profile.rules.some((rule) => rule.kind === kind)) {
      problems.push(`kind ${kind} has a share but no rule`);
    }
  }
  if (problems.length) throw new Error(`invalid load profile: ${problems.join('; ')}`);
  return profile;
};

export const readProfile = (file: string): LoadProfile =>
  validateProfile(JSON.parse(fs.readFileSync(file, 'utf8')) as LoadProfile);

export interface GeneratorTiming {
  meanKeySize: number;
  keySizeSigma: number;
  sameWindow: number;
  sameHour: number;
  burstSize: number;
  burstCount: number;
}

export const profileOfArrivals = (
  name: string,
  arrivals: readonly Arrival[],
  hours: number,
  timing: GeneratorTiming
): LoadProfile => {
  const kindCount = (kind: QueueKind): number =>
    arrivals.filter((alert) => alert.kind === kind).length;
  const byRule = new Map<string, ProfileRule>();
  for (const alert of arrivals) {
    const known = byRule.get(alert.ruleId);
    byRule.set(alert.ruleId, {
      id: alert.ruleId,
      kind: alert.kind,
      severity: alert.severity,
      riskScore: alert.riskScore,
      weight: (known?.weight ?? 0) + 1,
    });
  }
  return validateProfile({
    name,
    hours,
    alertsPerHour: arrivals.length / hours,
    ...timing,
    attackAlertShare: Object.fromEntries(
      QUEUE_KINDS.map((kind) => {
        const ofKind = arrivals.filter((alert) => alert.kind === kind);
        return [
          kind,
          ofKind.length
            ? ofKind.filter((alert) => alert.truth === 'attack').length / ofKind.length
            : 0,
        ];
      })
    ) as Record<QueueKind, number>,
    kindShares: Object.fromEntries(
      QUEUE_KINDS.map((kind) => [kind, kindCount(kind) / arrivals.length])
    ) as Record<QueueKind, number>,
    rules: [...byRule.values()],
  });
};
