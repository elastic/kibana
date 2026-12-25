/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CorpusRecord } from '@kbn/alert-triage-testbed';
import { sha256 } from '@kbn/alert-triage-testbed';
import {
  ANALYSIS_FIELDS,
  IDENTIFIER_FIELDS,
  IDENTIFIER_PREFIXES,
  INTEGRATION_FIELD_PREFIXES,
} from './decision_input_text';

export const PRIOR_SETTINGS = [
  'routine',
  'both',
  'shuffled',
  'routine_kind',
  'both_kind',
  'shuffled_kind',
] as const;
export type PriorSetting = (typeof PRIOR_SETTINGS)[number];

type PriorMix = 'routine' | 'both' | 'shuffled';
export type PriorPool = 'rule' | 'kind';

const mixOf = (setting: PriorSetting): PriorMix => setting.replace('_kind', '') as PriorMix;
const poolOf = (setting: PriorSetting): PriorPool => (setting.endsWith('_kind') ? 'kind' : 'rule');

export type PriorVerdict = 'true_positive' | 'false_positive';

export interface Prior {
  id: string;
  verdict: PriorVerdict;
  fields: Array<readonly [field: string, text: string]>;
}

const HARMLESS_LINES = { routine: 5, both: 3, shuffled: 3 } as const;
const ATTACK_LINES = { routine: 0, both: 3, shuffled: 3 } as const;
const FIELDS_PER_LINE = 6;
const MAX_VALUE_CHARS = 60;

const isIdentifier = (field: string): boolean =>
  IDENTIFIER_FIELDS.includes(field) ||
  IDENTIFIER_PREFIXES.some((prefix) => field.startsWith(prefix));

const isShownField = (field: string): boolean =>
  !isIdentifier(field) &&
  !field.startsWith('kibana.') &&
  field !== '@timestamp' &&
  (ANALYSIS_FIELDS.includes(field) ||
    INTEGRATION_FIELD_PREFIXES.some((prefix) => field.startsWith(prefix)));

const textOf = (value: unknown): string | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  if (Array.isArray(value) && value.length === 0) return undefined;
  const text = Array.isArray(value) ? value.join(', ') : String(value);
  return text.length > MAX_VALUE_CHARS ? `${text.slice(0, MAX_VALUE_CHARS)}...` : text;
};

export const shownValues = (record: CorpusRecord): Map<string, string> =>
  new Map(
    Object.keys(record.alert)
      .filter(isShownField)
      .sort((a, b) => a.localeCompare(b))
      .flatMap((field): Array<[string, string]> => {
        const text = textOf(record.alert[field]);
        return text === undefined ? [] : [[field, text]];
      })
  );

const familyOf = (record: CorpusRecord): string =>
  record.variant.baseScenarioId ?? record.scenarioId;

const isEligible = (record: CorpusRecord, candidate: CorpusRecord, pool: PriorPool): boolean =>
  candidate.split === 'dev' &&
  candidate.truth !== 'expected_middle' &&
  (pool === 'rule' ? candidate.rule.uuid === record.rule.uuid : candidate.kind === record.kind) &&
  candidate.id !== record.id &&
  candidate.scenarioId !== record.scenarioId &&
  familyOf(candidate) !== familyOf(record) &&
  candidate.variant.baseScenarioId !== record.scenarioId &&
  record.variant.baseScenarioId !== candidate.scenarioId;

const similarityOf = (target: Map<string, string>, candidate: Map<string, string>): number =>
  [...target].filter(([field, text]) => candidate.get(field) === text).length;

const hashOf = (...parts: string[]): string => sha256(parts.join('|'));

const nearest = (
  record: CorpusRecord,
  pool: readonly CorpusRecord[],
  count: number
): CorpusRecord[] => {
  const target = shownValues(record);
  return pool
    .map((candidate) => ({
      candidate,
      similarity: similarityOf(target, shownValues(candidate)),
      order: hashOf('nearest', record.id, candidate.id),
    }))
    .sort((a, b) => b.similarity - a.similarity || a.order.localeCompare(b.order))
    .slice(0, count)
    .map(({ candidate }) => candidate);
};

const verdictOf = (record: CorpusRecord): PriorVerdict =>
  record.truth === 'attack' ? 'true_positive' : 'false_positive';

const reassigned = (record: CorpusRecord, chosen: readonly CorpusRecord[]): PriorVerdict[] => {
  const labels = chosen.map(verdictOf);
  const order = chosen
    .map((candidate, index) => ({ index, key: hashOf('shuffle', record.id, candidate.id) }))
    .sort((a, b) => a.key.localeCompare(b.key));
  const shuffled = order.map(({ index }) => labels[index]);
  const unchanged = shuffled.every((label, index) => label === labels[index]);
  const first = labels.indexOf('true_positive');
  const other = labels.indexOf('false_positive');
  if (unchanged && first >= 0 && other >= 0) {
    [shuffled[first], shuffled[other]] = [shuffled[other], shuffled[first]];
  }
  return shuffled;
};

export const priorsOf = (
  record: CorpusRecord,
  corpus: readonly CorpusRecord[],
  setting: PriorSetting
): Prior[] => {
  const eligible = corpus.filter((candidate) => isEligible(record, candidate, poolOf(setting)));
  const harmless = nearest(
    record,
    eligible.filter((candidate) => candidate.truth === 'benign'),
    HARMLESS_LINES[mixOf(setting)]
  );
  const attacks = nearest(
    record,
    eligible.filter((candidate) => candidate.truth === 'attack'),
    ATTACK_LINES[mixOf(setting)]
  );
  const chosen = [...harmless, ...attacks].sort((a, b) =>
    hashOf('line', record.id, a.id).localeCompare(hashOf('line', record.id, b.id))
  );
  const verdicts =
    mixOf(setting) === 'shuffled' ? reassigned(record, chosen) : chosen.map(verdictOf);
  const target = shownValues(record);
  return chosen.map((candidate, index) => {
    const values = shownValues(candidate);
    const shared = [...values].filter(([field]) => target.has(field));
    const fields = (shared.length ? shared : [...values]).slice(0, FIELDS_PER_LINE);
    return { id: candidate.id, verdict: verdicts[index], fields };
  });
};

export const priorLinesOf = (
  record: CorpusRecord,
  corpus: readonly CorpusRecord[],
  setting: PriorSetting
): Array<readonly [field: string, text: string]> =>
  priorsOf(record, corpus, setting).map(
    (prior, index) =>
      [
        `prior_verdict_${index + 1}`,
        `${prior.verdict} | ${prior.fields.map(([field, text]) => `${field}=${text}`).join('; ')}`,
      ] as const
  );

const NEAREST_COUNT = 6;

export const nearestAttackShare = (
  record: CorpusRecord,
  corpus: readonly CorpusRecord[],
  pool: PriorPool = 'rule'
): number => {
  const eligible = corpus.filter(
    (candidate) => candidate.truth !== 'expected_middle' && isEligible(record, candidate, pool)
  );
  const chosen = nearest(record, eligible, NEAREST_COUNT);
  return chosen.length
    ? chosen.filter((candidate) => candidate.truth === 'attack').length / chosen.length
    : 0.5;
};

export interface PriorPairRanking {
  pairs: number;
  accuracy: number;
}

export const nearestPairRanking = (
  corpus: readonly CorpusRecord[],
  split: string,
  pool: PriorPool = 'rule'
): PriorPairRanking => {
  const attacks = corpus.filter((record) => record.split === split && record.truth === 'attack');
  const twins = corpus.filter(
    (record) => record.split === split && record.truth === 'benign' && record.variant.baseScenarioId
  );
  const pairs = twins.flatMap((twin) =>
    attacks
      .filter((attack) => attack.scenarioId === twin.variant.baseScenarioId)
      .map((attack): number => {
        const [attackScore, twinScore] = [
          nearestAttackShare(attack, corpus, pool),
          nearestAttackShare(twin, corpus, pool),
        ];
        return attackScore > twinScore ? 1 : attackScore === twinScore ? 0.5 : 0;
      })
  );
  return {
    pairs: pairs.length,
    accuracy: pairs.length ? pairs.reduce((sum, win) => sum + win, 0) / pairs.length : 0,
  };
};
