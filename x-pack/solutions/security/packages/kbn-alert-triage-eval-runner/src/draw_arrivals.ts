/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CorpusRecord } from '@kbn/alert-triage-testbed';
import { isRoutine } from './expected_filter';
import type { Lane } from './lanes';
import type { LoadProfile, ProfileRule } from './load_profile';
import { createRng } from './replay_rng';
import { QUEUE_KINDS, SEVERITIES } from './replay_types';
import type { Arrival, QueueKind, ReplayTruth, Rng, Severity } from './replay_types';

const WINDOW_MS = 5 * 60 * 1000;
const WINDOWS_PER_HOUR = 12;

export interface DrawOptions {
  profile: LoadProfile;
  records: readonly CorpusRecord[];
  lanes: ReadonlyMap<string, Lane>;
  seed: string;
  routineShare?: number;
}

const splitByWeight = (total: number, weights: readonly number[]): number[] => {
  const sum = weights.reduce((a, b) => a + b, 0);
  const sizes = weights.map((weight) => Math.max(1, Math.floor((total * weight) / sum)));
  let spare = total - sizes.reduce((a, b) => a + b, 0);
  for (let i = 0; spare !== 0 && sizes.length > 0; i = (i + 1) % sizes.length) {
    const step = spare > 0 ? 1 : -1;
    if (step > 0 || sizes[i] > 1) {
      sizes[i] += step;
      spare -= step;
    }
    if (step < 0 && sizes.every((size) => size === 1)) spare = 0;
  }
  return sizes;
};

const windowsOf = (rng: Rng, count: number, profile: LoadProfile): number[] => {
  const total = Math.max(1, Math.round((profile.hours * 60) / (WINDOW_MS / 60000)));
  const windows = [rng.int(total)];
  for (let i = 1; i < count; i++) {
    const previous = windows[i - 1];
    const roll = rng.next();
    if (roll < profile.sameWindow) windows.push(previous);
    else if (roll < profile.sameWindow + profile.sameHour) {
      const hourStart = previous - (previous % WINDOWS_PER_HOUR);
      windows.push(Math.min(total - 1, hourStart + rng.int(WINDOWS_PER_HOUR)));
    } else windows.push(rng.int(total));
  }
  return windows;
};

const pickWeighted = <T extends { weight: number }>(rng: Rng, items: readonly T[]): T => {
  const sum = items.reduce((total, item) => total + item.weight, 0);
  let roll = rng.next() * sum;
  return items.find((item) => (roll -= item.weight) < 0) ?? items[0];
};

const severityOf = (record: CorpusRecord): Severity => {
  const value = record.alert['kibana.alert.severity'];
  return SEVERITIES.find((severity) => severity === value) ?? 'medium';
};

const riskOf = (record: CorpusRecord): number => {
  const value = record.alert['kibana.alert.risk_score'];
  return typeof value === 'number' ? value : 47;
};

const truthOf = (record: CorpusRecord): ReplayTruth | undefined =>
  record.truth === 'expected_middle' ? undefined : record.truth;

const recordsByTruth = (records: readonly CorpusRecord[]): Record<ReplayTruth, CorpusRecord[]> => ({
  attack: records.filter((record) => truthOf(record) === 'attack'),
  benign: records.filter((record) => truthOf(record) === 'benign'),
});

interface KeyDraw {
  keyId: string;
  size: number;
  truth: ReplayTruth;
  windows: number[];
}

const shuffled = <T>(rng: Rng, items: readonly T[]): T[] => {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};

const keysOf = (rng: Rng, kind: QueueKind, total: number, profile: LoadProfile): KeyDraw[] => {
  if (total <= 0) return [];
  const count = Math.max(1, Math.min(total, Math.round(total / profile.meanKeySize)));
  const weights = Array.from({ length: count }, () =>
    Math.exp(profile.keySizeSigma * rng.normal())
  );
  const sizes = splitByWeight(total, weights).sort((a, b) => b - a);
  let bursts = profile.burstCount;
  const draws = sizes.map((size, index) => {
    const windows = windowsOf(rng, size, profile);
    if (bursts > 0 && size >= profile.burstSize) {
      windows.fill(windows[0], 0, profile.burstSize);
      bursts -= 1;
    }
    return { keyId: `${kind}-${index}`, size, windows };
  });
  const target = total * profile.attackAlertShare[kind];
  let attackAlerts = 0;
  return shuffled(rng, draws).map((draw) => {
    const truth: ReplayTruth = attackAlerts + draw.size / 2 < target ? 'attack' : 'benign';
    if (truth === 'attack') attackAlerts += draw.size;
    return { ...draw, truth };
  });
};

const pickRecord = (rng: Rng, records: readonly CorpusRecord[]): CorpusRecord | undefined =>
  records.length ? records[rng.int(records.length)] : undefined;

const arrivalAt = (rng: Rng, window: number): number => window * WINDOW_MS + rng.int(WINDOW_MS);

export const drawArrivals = ({
  profile,
  records,
  lanes,
  seed,
  routineShare,
}: DrawOptions): Arrival[] => {
  const rng = createRng(`${seed}:draw:${profile.name}`);
  const total = Math.round(profile.alertsPerHour * profile.hours);
  const laned = records.filter((record) => lanes.has(record.id));
  const pool = recordsByTruth(laned);
  const routine = pool.benign.filter(isRoutine);
  const hard = pool.benign.filter((record) => !isRoutine(record));
  const arrivals: Arrival[] = [];
  for (const kind of QUEUE_KINDS) {
    const kindTotal = Math.round(total * (profile.kindShares[kind] ?? 0));
    const rules: ProfileRule[] = profile.rules.filter((rule) => rule.kind === kind);
    for (const key of keysOf(rng, kind, kindTotal, profile)) {
      const candidates =
        key.truth === 'benign' && routineShare !== undefined
          ? rng.next() < routineShare
            ? routine
            : hard
          : pool[key.truth];
      const record = kind === 'cloud' ? pickRecord(rng, candidates) : undefined;
      const rule = record ? undefined : pickWeighted(rng, rules);
      const base = record
        ? {
            ruleId: record.rule.uuid,
            severity: severityOf(record),
            riskScore: riskOf(record),
            recordId: record.id,
            lane: lanes.get(record.id),
          }
        : {
            ruleId: rule?.id ?? kind,
            severity: rule?.severity ?? 'low',
            riskScore: rule?.riskScore ?? 21,
          };
      key.windows.forEach((window, index) => {
        arrivals.push({
          ...base,
          id: `${key.keyId}-${index}`,
          atMs: arrivalAt(rng, window),
          kind,
          keyId: key.keyId,
          truth: key.truth,
        });
      });
    }
  }
  return arrivals;
};
