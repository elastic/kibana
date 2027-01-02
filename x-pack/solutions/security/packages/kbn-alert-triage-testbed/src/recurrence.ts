/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { sha256 } from './canonical';
import type { PackScenario } from './pack';
import type { CorpusRecord } from './schema';

export const RECURRENCE_PROFILES = ['none', 'independent', 'routine_heavy'] as const;
export type RecurrenceProfile = (typeof RECURRENCE_PROFILES)[number];

export const ASSUMED_PROFILES: readonly RecurrenceProfile[] = ['routine_heavy'];

export const MAX_OCCURRENCES = 8;
export const RECURRENCE_SPAN_DAYS = 14;
const MEAN_EARLIER_OCCURRENCES = 2;
const ROUTINE_MEAN_EARLIER_OCCURRENCES = 4;
const ATTACK_MEAN_EARLIER_OCCURRENCES = 0.3;
const ROUTINE_KINDS: ReadonlySet<string> = new Set(['routine_admin', 'routine_template']);

export const GATE_BAND: readonly [number, number] = [0.45, 0.55];

export const recurrenceProfileOf = (value: string): RecurrenceProfile => {
  const found = RECURRENCE_PROFILES.find((name) => name === value);
  if (!found) {
    throw new Error(
      `--recurrence must be one of ${RECURRENCE_PROFILES.join(', ')}, got "${value}"`
    );
  }
  return found;
};

const unitOf = (key: string): number => parseInt(sha256(key).slice(0, 8), 16) / 0x100000000;

const meanEarlierOf = (profile: RecurrenceProfile, scenario: PackScenario): number => {
  if (profile !== 'routine_heavy') return MEAN_EARLIER_OCCURRENCES;
  if (scenario.truth === 'attack') return ATTACK_MEAN_EARLIER_OCCURRENCES;
  return ROUTINE_KINDS.has(scenario.variantKind)
    ? ROUTINE_MEAN_EARLIER_OCCURRENCES
    : MEAN_EARLIER_OCCURRENCES;
};

export const earlierOffsetsOf = (
  profile: RecurrenceProfile,
  seed: string,
  scenario: PackScenario
): number[] => {
  if (profile === 'none' || (scenario.rule.type === 'new_terms' && !scenario.repeatFields))
    return [];
  const drawKey = `${seed}:recurrence:${profile === 'independent' ? (scenario.baseScenarioId ?? scenario.id) : scenario.id}`;
  const keepGoing = meanEarlierOf(profile, scenario) / (1 + meanEarlierOf(profile, scenario));
  let count = 0;
  while (count < MAX_OCCURRENCES - 1 && unitOf(`${drawKey}:more:${count}`) < keepGoing) count += 1;
  return Array.from({ length: RECURRENCE_SPAN_DAYS }, (_unused, at) => at + 1)
    .sort((a, b) => unitOf(`${drawKey}:day:${a}`) - unitOf(`${drawKey}:day:${b}`))
    .slice(0, count)
    .sort((a, b) => b - a);
};

export const withoutEarlierOccurrences = (records: CorpusRecord[]): CorpusRecord[] =>
  records.filter(
    (record) => !record.occurrence || record.occurrence.index === record.occurrence.total - 1
  );

const ENTITY_FIELDS = [
  'user.name',
  'okta.actor.alternate_id',
  'aws.cloudtrail.user_identity.arn',
  'github.actor',
  'kubernetes.audit.user.username',
  'host.name',
];

const entityOf = (alert: CorpusRecord['alert']): string =>
  String(ENTITY_FIELDS.map((field) => alert[field]).find((value) => value !== undefined) ?? '');

const dayOf = (alert: CorpusRecord['alert']): string => String(alert['@timestamp']).slice(0, 10);

const auc = (attack: number[], benign: number[]): number => {
  if (!attack.length || !benign.length) return 0.5;
  let wins = 0;
  for (const a of attack) for (const b of benign) wins += a > b ? 1 : a === b ? 0.5 : 0;
  return wins / (attack.length * benign.length);
};

export interface RecurrenceSignal {
  name: string;
  auc: number;
}

export const recurrenceSignals = (records: CorpusRecord[]): RecurrenceSignal[] => {
  const test = records.filter(
    (record) => record.split === 'test' && record.truth !== 'expected_middle'
  );
  const groups = new Map<string, CorpusRecord[]>();
  for (const record of test) {
    const key = `${record.rule.uuid}|${entityOf(record.alert)}`;
    groups.set(key, [...(groups.get(key) ?? []), record]);
  }
  const countOf = (record: CorpusRecord): number =>
    groups.get(`${record.rule.uuid}|${entityOf(record.alert)}`)?.length ?? 0;
  const daysOf = (record: CorpusRecord): number =>
    new Set(
      groups
        .get(`${record.rule.uuid}|${entityOf(record.alert)}`)
        ?.map((member) => dayOf(member.alert))
    ).size;
  const attacks = test.filter((record) => record.truth === 'attack');
  const benign = test.filter((record) => record.truth !== 'attack');
  return [
    { name: 'alerts per rule and entity', auc: auc(attacks.map(countOf), benign.map(countOf)) },
    {
      name: 'distinct days per rule and entity',
      auc: auc(attacks.map(daysOf), benign.map(daysOf)),
    },
  ];
};
