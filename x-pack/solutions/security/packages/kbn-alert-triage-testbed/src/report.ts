/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CLOUD_KINDS, isModelProvenance } from './schema';
import { GATE_BAND, recurrenceSignals, withoutEarlierOccurrences } from './recurrence';
import type { CorpusRecord, Kind, Manifest } from './schema';
import {
  corpusGiveaways,
  corpusPresenceGiveaways,
  rulePresenceGaps,
  crudePairRanking,
  overallPairAccuracy,
  ungatedKinds,
} from './shortcut_gates';
import type { KindGiveaway, RulePresenceGap } from './shortcut_gates';

export const MIN_ATTACK_SCENARIOS = 150;
export const MIN_RULES = 25;
export const MIN_KINDS = 5;
export const MIN_TWINS_PER_RULE = 3;
export const MIN_NON_MODEL_SHARE = 0.4;
export const MIN_PER_AGGREGATE_RULE_TYPE = 3;

export const leakBound = (distinctScenarios: number): number | undefined =>
  distinctScenarios > 0 ? 3 / distinctScenarios : undefined;

export interface CriterionResult {
  id: string;
  description: string;
  required: string;
  actual: string;
  pass: boolean;
}

const distinct = <T>(values: T[]): number => new Set(values).size;

const scenarioCount = (records: CorpusRecord[], truth: CorpusRecord['truth']): number =>
  distinct(records.filter((record) => record.truth === truth).map((record) => record.scenarioId));

const nonModelShare = (records: CorpusRecord[]): number =>
  records.length
    ? records.filter((record) => !isModelProvenance(record.provenance)).length / records.length
    : 0;

const rulesOfType = (records: CorpusRecord[], match: (record: CorpusRecord) => boolean): number =>
  distinct(records.filter(match).map((record) => record.rule.uuid));

const kindGroup = (kind: Kind): string =>
  (CLOUD_KINDS as readonly string[]).includes(kind) ? kind : 'endpoint';

const pct = (value: number): string => `${(value * 100).toFixed(1)}%`;

export const checkTestCriteria = (
  corpus: CorpusRecord[],
  validationPassed: boolean
): CriterionResult[] => {
  const test = corpus.filter((record) => record.split === 'test');
  const attacks = test.filter((record) => record.truth === 'attack');
  const benign = test.filter((record) => record.truth === 'benign');
  const attackScenarios = scenarioCount(test, 'attack');
  const benignScenarios = scenarioCount(test, 'benign');
  const ruleCount = distinct(test.map((record) => record.rule.uuid));
  const kindCount = distinct(test.map((record) => kindGroup(record.kind)));
  const typeKnown = test.every((record) => record.rule.type !== undefined);

  const twinsPerRule = new Map<string, Set<string>>();
  const twinKindsPerRule = new Map<string, Set<string>>();
  for (const record of benign.filter((entry) => entry.variant.twinClass === 'hard')) {
    const rule = record.rule.uuid;
    twinsPerRule.set(rule, (twinsPerRule.get(rule) ?? new Set()).add(record.scenarioId));
    twinKindsPerRule.set(rule, (twinKindsPerRule.get(rule) ?? new Set()).add(record.variant.kind));
  }
  const rulesBelowTwinFloor = [...new Set(test.map((record) => record.rule.uuid))].filter(
    (rule) =>
      (twinsPerRule.get(rule)?.size ?? 0) < MIN_TWINS_PER_RULE ||
      (twinKindsPerRule.get(rule)?.size ?? 0) < 2
  ).length;

  const aggregate = {
    esql: rulesOfType(
      test,
      (record) => record.rule.type === 'esql' && record.rule.aggregation === true
    ),
    threshold: rulesOfType(test, (record) => record.rule.type === 'threshold'),
    newTerms: rulesOfType(test, (record) => record.rule.type === 'new_terms'),
  };
  const attackShare = nonModelShare(attacks);
  const benignShare = nonModelShare(benign);

  return [
    {
      id: '1',
      description: 'distinct attack scenarios, and at least as many distinct benign scenarios',
      required: `attack >= ${MIN_ATTACK_SCENARIOS}, benign >= attack`,
      actual: `attack ${attackScenarios}, benign ${benignScenarios}`,
      pass: attackScenarios >= MIN_ATTACK_SCENARIOS && benignScenarios >= attackScenarios,
    },
    {
      id: '2a',
      description: 'rules and kinds',
      required: `rules >= ${MIN_RULES}, kinds >= ${MIN_KINDS}`,
      actual: `rules ${ruleCount}, kinds ${kindCount}`,
      pass: ruleCount >= MIN_RULES && kindCount >= MIN_KINDS,
    },
    {
      id: '2b',
      description:
        'rule types known, with at least 3 ES|QL aggregation, threshold and new-terms rules each',
      required: `all typed, each >= ${MIN_PER_AGGREGATE_RULE_TYPE}`,
      actual: `${typeKnown ? 'all typed' : 'untyped records'}, esql-aggregation ${aggregate.esql}, threshold ${aggregate.threshold}, new_terms ${aggregate.newTerms}`,
      pass:
        typeKnown &&
        aggregate.esql >= MIN_PER_AGGREGATE_RULE_TYPE &&
        aggregate.threshold >= MIN_PER_AGGREGATE_RULE_TYPE &&
        aggregate.newTerms >= MIN_PER_AGGREGATE_RULE_TYPE,
    },
    {
      id: '3',
      description: 'hard benign twins per rule, of at least 2 variant kinds',
      required: `every rule >= ${MIN_TWINS_PER_RULE} twins of >= 2 kinds`,
      actual: `${rulesBelowTwinFloor} of ${ruleCount} rules below the floor`,
      pass: ruleCount > 0 && rulesBelowTwinFloor === 0,
    },
    {
      id: '4',
      description: 'non-model provenance within each label',
      required: `attack >= ${pct(MIN_NON_MODEL_SHARE)}, benign >= ${pct(MIN_NON_MODEL_SHARE)}`,
      actual: `attack ${pct(attackShare)}, benign ${pct(benignShare)}`,
      pass: attackShare >= MIN_NON_MODEL_SHARE && benignShare >= MIN_NON_MODEL_SHARE,
    },
    {
      id: '5',
      description: 'validation passes without errors',
      required: 'no errors',
      actual: validationPassed ? 'no errors' : 'errors',
      pass: validationPassed,
    },
  ];
};

export interface ShortcutBaseline {
  field: string;
  values: number;
  accuracy: number;
}

const rangeOf = (alert: CorpusRecord['alert']): string => {
  const address = alert['source.ip'] ?? alert['github.actor_ip'];
  return typeof address === 'string' ? address.split('.').slice(0, 3).join('.') : '-';
};

const ACTOR_FIELDS = ['user.name', 'source.ip', 'user_agent.original'];

const SHORTCUTS: Array<[string, (record: CorpusRecord) => string]> = [
  ['hour of @timestamp', (record) => String(record.alert['@timestamp']).slice(11, 13)],
  ['source address range (/24)', (record) => rangeOf(record.alert)],
  [
    'user name',
    (record) => String(record.alert['user.name'] ?? record.alert['okta.actor.alternate_id'] ?? '-'),
  ],
  ['user agent', (record) => String(record.alert['user_agent.original'] ?? '-')],
  [
    'hour and address range',
    (record) => `${String(record.alert['@timestamp']).slice(11, 13)}|${rangeOf(record.alert)}`,
  ],
  ['number of alert fields', (record) => String(Object.keys(record.alert).length)],
  [
    'which actor fields are present',
    (record) =>
      ACTOR_FIELDS.map((field) => (record.alert[field] === undefined ? '0' : '1')).join(''),
  ],
  ['set of alert field names', (record) => Object.keys(record.alert).sort().join(',')],
  [
    'user name and address range',
    (record) => `${String(record.alert['user.name'] ?? '-')}|${rangeOf(record.alert)}`,
  ],
];

const leaveOneOutAccuracy = (
  records: CorpusRecord[],
  valueOf: (record: CorpusRecord) => string
): { accuracy: number; values: number } => {
  const counts = new Map<string, { attack: number; benign: number }>();
  const total = { attack: 0, benign: 0 };
  for (const record of records) {
    const truth = record.truth === 'attack' ? 'attack' : 'benign';
    const value = valueOf(record);
    const entry = counts.get(value) ?? { attack: 0, benign: 0 };
    entry[truth] += 1;
    counts.set(value, entry);
    total[truth] += 1;
  }
  const hits = records.filter((record) => {
    const truth = record.truth === 'attack' ? 'attack' : 'benign';
    const entry = { ...(counts.get(valueOf(record)) as { attack: number; benign: number }) };
    entry[truth] -= 1;
    const guess =
      entry.attack === entry.benign
        ? total.attack > total.benign
          ? 'attack'
          : 'benign'
        : entry.attack > entry.benign
          ? 'attack'
          : 'benign';
    return guess === truth;
  }).length;
  return { accuracy: records.length ? hits / records.length : 0, values: counts.size };
};

export const shortcutBaselines = (records: CorpusRecord[]): ShortcutBaseline[] => {
  const test = withoutEarlierOccurrences(records).filter(
    (record) => record.split === 'test' && record.truth !== 'expected_middle'
  );
  return SHORTCUTS.map(([field, valueOf]) => ({ field, ...leaveOneOutAccuracy(test, valueOf) }));
};

export const majorityFloor = (records: CorpusRecord[]): number => {
  const test = withoutEarlierOccurrences(records).filter(
    (record) => record.split === 'test' && record.truth !== 'expected_middle'
  );
  const attacks = test.filter((record) => record.truth === 'attack').length;
  return test.length ? Math.max(attacks, test.length - attacks) / test.length : 0;
};

const describeGiveaways = (items: KindGiveaway[], ungated: string[]): string => {
  const note = ungated.length ? ` (not gated, one label only: ${ungated.join(', ')})` : '';
  return `${describeFound(items)}${note}`;
};

const describeRuleGaps = (items: RulePresenceGap[]): string =>
  items.length
    ? items
        .slice(0, 5)
        .map(
          (item) =>
            `${item.rule}: ${item.field} on ${pct(item.withLabel)} of ${item.label} records and ${pct(item.withoutLabel)} of the other`
        )
        .join('; ')
    : 'none';

const describeFound = (items: KindGiveaway[]): string =>
  items.length
    ? items
        .slice(0, 5)
        .map(
          (item) =>
            `${item.kind} ${item.field}=${item.value} -> ${item.label} (${pct(item.share)} of ${item.count})`
        )
        .join('; ')
    : 'none';

export const checkShortcutGates = (
  all: CorpusRecord[],
  allFamilySlice: CorpusRecord[] = all
): CriterionResult[] => {
  const corpus = withoutEarlierOccurrences(all);
  const familySlice = withoutEarlierOccurrences(allFamilySlice);
  const exact = corpusGiveaways(corpus);
  const presence = corpusPresenceGiveaways(familySlice);
  const ungated = ungatedKinds(corpus);
  const withinRule = rulePresenceGaps(familySlice);
  return [
    {
      id: 'G1',
      description: 'no exact field value names a label',
      required: 'none',
      actual: describeGiveaways(exact, ungated),
      pass: exact.length === 0,
    },
    {
      id: 'G2',
      description: 'no field is present for one label and absent for the other',
      required: 'none',
      actual: describeGiveaways(presence, ungated),
      pass: presence.length === 0,
    },
    {
      id: 'G2r',
      description: 'within each rule, no field is present for one label and absent for the other',
      required: 'none',
      actual: describeRuleGaps(withinRule),
      pass: withinRule.length === 0,
    },
  ];
};

export const crudeScoreLines = (corpus: CorpusRecord[]): string[] =>
  ['dev', 'test'].map((split) => {
    const rankings = crudePairRanking(withoutEarlierOccurrences(corpus), split);
    const kinds = rankings
      .map((item) => `${item.kind} ${(item.accuracy * 100).toFixed(0)}%`)
      .join(', ');
    return `${split}: ${pct(overallPairAccuracy(rankings))} of ${rankings.reduce((sum, item) => sum + item.pairs, 0)} pairs (${kinds})`;
  });

export const checkRecurrenceGate = (
  corpus: CorpusRecord[],
  recurrence: Manifest['recurrence']
): CriterionResult[] => {
  if (!recurrence) return [];
  const signals = recurrenceSignals(corpus);
  const [low, high] = GATE_BAND;
  const actual = signals.map((signal) => `${signal.name} ${signal.auc.toFixed(3)}`).join(', ');
  return [
    {
      id: 'G3',
      description: recurrence.assumed
        ? `recurrence counts do not predict the label (profile ${recurrence.profile} is assumed to link them, shown for information)`
        : 'recurrence counts do not predict the label',
      required: `AUC of attack against benign within ${low} to ${high} on the test split`,
      actual,
      pass:
        recurrence.assumed || signals.every((signal) => signal.auc >= low && signal.auc <= high),
    },
  ];
};
