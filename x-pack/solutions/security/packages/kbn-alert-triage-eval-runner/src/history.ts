/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CorpusRecord } from '@kbn/alert-triage-testbed';
import { sha256 } from '@kbn/alert-triage-testbed';

export interface HistoryRates {
  attackRecurs: number;
  benignRecurs: number;
}

export const HISTORY_SETTINGS = {
  informative: { attackRecurs: 0.1, benignRecurs: 0.85 },
  partial: { attackRecurs: 0.3, benignRecurs: 0.7 },
  uninformative: { attackRecurs: 0.6, benignRecurs: 0.6 },
} as const satisfies Record<string, HistoryRates>;

export type HistorySetting = keyof typeof HISTORY_SETTINGS;

export const HISTORY_SETTING_NAMES = Object.keys(HISTORY_SETTINGS) as HistorySetting[];

const MAX_PRIOR_ALERTS = 200;
const MEAN_EXTRA_ALERTS = 10;

const unitOf = (key: string): number => parseInt(sha256(key).slice(0, 8), 16) / 0x100000000;

const recurrenceRateOf = (record: CorpusRecord, rates: HistoryRates): number =>
  record.truth === 'attack' ? rates.attackRecurs : rates.benignRecurs;

export interface HistoryCounts {
  sameUser: number;
  sameSourceIp: number;
  sameUserAgent: number;
}

export const historyCountsOf = (record: CorpusRecord, setting: HistorySetting): HistoryCounts => {
  const rates = HISTORY_SETTINGS[setting];
  const recurs = unitOf(`${setting}|recurs|${record.scenarioId}`) < recurrenceRateOf(record, rates);
  if (!recurs) return { sameUser: 0, sameSourceIp: 0, sameUserAgent: 0 };
  const sameUser = Math.min(
    MAX_PRIOR_ALERTS,
    3 + Math.floor(-Math.log(1 - unitOf(`${setting}|count|${record.id}`)) * MEAN_EXTRA_ALERTS)
  );
  const share = (part: string): number =>
    Math.floor(sameUser * (0.5 + 0.5 * unitOf(`${setting}|${part}|${record.id}`)));
  return { sameUser, sameSourceIp: share('ip'), sameUserAgent: share('agent') };
};

export const historyLinesOf = (
  record: CorpusRecord,
  setting: HistorySetting
): Array<readonly [field: string, text: string]> => {
  const counts = historyCountsOf(record, setting);
  return [
    ['history.same_user_this_rule_30d', String(counts.sameUser)],
    ['history.same_source_ip_this_rule_30d', String(counts.sameSourceIp)],
    ['history.same_user_agent_for_this_user_30d', String(counts.sameUserAgent)],
  ];
};
