/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CorpusRecord } from './schema';

export interface Labelled {
  fields: Record<string, unknown>;
  truth: string;
}

export interface Giveaway {
  field: string;
  value: string | undefined;
  label: string;
  share: number;
  coverage: number;
  count: number;
}

export const FIELDS_NOT_OFFERED = /^(kibana\.(?!alert\.context\.)|@timestamp|burst\.|agent\.)/;
export const MIN_GIVEAWAY_RECORDS = 10;
export const GIVEAWAY_SHARE = 0.9;
export const GIVEAWAY_COVERAGE = 0.1;

export const giveawaysOf = (entries: Labelled[]): Giveaway[] => {
  const totals = new Map<string, number>();
  for (const entry of entries) totals.set(entry.truth, (totals.get(entry.truth) ?? 0) + 1);
  const fields = new Set(
    entries
      .flatMap((entry) => Object.keys(entry.fields))
      .filter((key) => !FIELDS_NOT_OFFERED.test(key))
  );
  return [...fields].flatMap((field) => {
    const byValue = new Map<string | undefined, Map<string, number>>();
    for (const entry of entries) {
      const value = JSON.stringify(entry.fields[field]);
      const labels = byValue.get(value) ?? new Map<string, number>();
      labels.set(entry.truth, (labels.get(entry.truth) ?? 0) + 1);
      byValue.set(value, labels);
    }
    return [...byValue].flatMap(([value, labels]) => {
      const count = [...labels.values()].reduce((sum, n) => sum + n, 0);
      return [...labels]
        .map(([label, n]) => ({
          field,
          value,
          label,
          share: n / count,
          coverage: n / (totals.get(label) ?? 1),
          count,
        }))
        .filter(
          (item) =>
            item.count >= MIN_GIVEAWAY_RECORDS &&
            item.share >= GIVEAWAY_SHARE &&
            item.coverage >= GIVEAWAY_COVERAGE
        );
    });
  });
};

export const presenceOf = (entries: Labelled[]): Labelled[] =>
  entries.map((entry) => ({
    truth: entry.truth,
    fields: Object.fromEntries(Object.keys(entry.fields).map((key) => [key, true])),
  }));

const labelledRecords = (records: CorpusRecord[]): CorpusRecord[] =>
  records.filter((record) => record.truth !== 'expected_middle');

const byKind = (records: CorpusRecord[]): Map<string, Labelled[]> => {
  const groups = new Map<string, Labelled[]>();
  for (const record of labelledRecords(records)) {
    const entries = groups.get(record.kind) ?? [];
    entries.push({ fields: record.alert, truth: record.truth });
    groups.set(record.kind, entries);
  }
  return groups;
};

const hasBothLabels = (entries: Labelled[]): boolean =>
  new Set(entries.map((entry) => entry.truth)).size > 1;

export const ungatedKinds = (records: CorpusRecord[]): string[] =>
  [...byKind(records)].filter(([, entries]) => !hasBothLabels(entries)).map(([kind]) => kind);

const gatedKinds = (records: CorpusRecord[]): Array<[string, Labelled[]]> =>
  [...byKind(records)].filter(([, entries]) => hasBothLabels(entries));

export interface KindGiveaway extends Giveaway {
  kind: string;
}

export const corpusGiveaways = (records: CorpusRecord[]): KindGiveaway[] =>
  gatedKinds(records).flatMap(([kind, entries]) =>
    giveawaysOf(entries).map((item) => ({ ...item, kind }))
  );

export const corpusPresenceGiveaways = (records: CorpusRecord[]): KindGiveaway[] =>
  gatedKinds(records).flatMap(([kind, entries]) =>
    giveawaysOf(presenceOf(entries)).map((item) => ({ ...item, kind }))
  );

export const RULE_PRESENCE_GAP = 0.5;

export interface RulePresenceGap {
  rule: string;
  field: string;
  label: string;
  withLabel: number;
  withoutLabel: number;
}

const presenceRate = (entries: Labelled[], field: string): number =>
  entries.filter((entry) => field in entry.fields).length / entries.length;

export const rulePresenceGaps = (records: CorpusRecord[]): RulePresenceGap[] => {
  const groups = new Map<string, { name: string; entries: Labelled[] }>();
  for (const record of labelledRecords(records)) {
    const group = groups.get(record.rule.uuid) ?? { name: record.rule.name, entries: [] };
    group.entries.push({ fields: record.alert, truth: record.truth });
    groups.set(record.rule.uuid, group);
  }
  return [...groups.values()]
    .filter(({ entries }) => hasBothLabels(entries))
    .flatMap(({ name, entries }) => {
      const attacks = entries.filter((entry) => entry.truth === 'attack');
      const others = entries.filter((entry) => entry.truth !== 'attack');
      if (!attacks.length || !others.length) return [];
      const fields = new Set(
        entries
          .flatMap((entry) => Object.keys(entry.fields))
          .filter((key) => !FIELDS_NOT_OFFERED.test(key))
      );
      return [...fields].flatMap((field) => {
        const attackRate = presenceRate(attacks, field);
        const otherRate = presenceRate(others, field);
        if (Math.abs(attackRate - otherRate) < RULE_PRESENCE_GAP) return [];
        const attackHeavy = attackRate > otherRate;
        return [
          {
            rule: name,
            field,
            label: attackHeavy ? 'attack' : 'benign',
            withLabel: Math.max(attackRate, otherRate),
            withoutLabel: Math.min(attackRate, otherRate),
          },
        ];
      });
    });
};

export const familyRecords = (records: CorpusRecord[], variantKind: string): CorpusRecord[] => {
  const members = records.filter((record) => record.variant.kind === variantKind);
  const rules = new Set(members.map((record) => record.rule.uuid));
  const memberIds = new Set(members.map((record) => record.id));
  return [
    ...members,
    ...records.filter(
      (record) =>
        !memberIds.has(record.id) && record.truth === 'attack' && rules.has(record.rule.uuid)
    ),
  ];
};

const SCRIPT_AGENTS = ['python-requests', 'curl', 'kali', 'Boto3'];

const isScripted = (alert: Record<string, unknown>): boolean => {
  const agent = String(alert['user_agent.original'] ?? '');
  return SCRIPT_AGENTS.some((marker) => agent.includes(marker));
};

const notUs = (value: unknown): boolean =>
  value !== undefined && value !== null && value !== 'US' && value !== 'United States';

export const crudeScore = (record: CorpusRecord): number => {
  const { alert } = record;
  const flags: boolean[] =
    record.kind === 'aws'
      ? [
          alert['aws.cloudtrail.user_identity.session_context.mfa_authenticated'] === 'false',
          alert['aws.cloudtrail.user_identity.type'] === 'IAMUser',
          isScripted(alert),
          notUs(alert['source.geo.country_iso_code']),
        ]
      : record.kind === 'okta'
        ? [
            alert['okta.security_context.is_proxy'] === true,
            notUs(alert['client.geo.country_name']),
            isScripted(alert),
          ]
        : record.kind === 'github'
          ? [
              isScripted(alert),
              notUs(alert['github.actor_location.country_name']),
              String(alert['github.programmatic_access_type']).includes('classic'),
            ]
          : record.kind === 'kubernetes'
            ? [
                isScripted(alert),
                String(alert['kubernetes.audit.user.groups']).includes('system:serviceaccounts'),
              ]
            : [];
  return flags.filter(Boolean).length;
};

export interface PairRanking {
  kind: string;
  pairs: number;
  accuracy: number;
}

export const crudePairRanking = (records: CorpusRecord[], split: string): PairRanking[] => {
  const attacksByScenario = new Map<string, CorpusRecord[]>();
  for (const record of records) {
    if (record.split === split && record.truth === 'attack') {
      attacksByScenario.set(record.scenarioId, [
        ...(attacksByScenario.get(record.scenarioId) ?? []),
        record,
      ]);
    }
  }
  const tallies = new Map<string, { wins: number; pairs: number }>();
  for (const twin of records) {
    const base = attacksByScenario.get(twin.variant.baseScenarioId ?? '') ?? [];
    if (twin.split === split && twin.truth === 'benign') {
      const tally = tallies.get(twin.kind) ?? { wins: 0, pairs: 0 };
      for (const attack of base) {
        const [attackScore, twinScore] = [crudeScore(attack), crudeScore(twin)];
        tally.pairs += 1;
        tally.wins += attackScore > twinScore ? 1 : attackScore === twinScore ? 0.5 : 0;
      }
      tallies.set(twin.kind, tally);
    }
  }
  return [...tallies]
    .filter(([, tally]) => tally.pairs > 0)
    .map(([kind, tally]) => ({ kind, pairs: tally.pairs, accuracy: tally.wins / tally.pairs }));
};

export const overallPairAccuracy = (rankings: PairRanking[]): number => {
  const pairs = rankings.reduce((sum, item) => sum + item.pairs, 0);
  return pairs ? rankings.reduce((sum, item) => sum + item.accuracy * item.pairs, 0) / pairs : 0;
};
