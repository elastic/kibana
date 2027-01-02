/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CorpusRecord } from '@kbn/alert-triage-testbed';
import { sha256 } from '@kbn/alert-triage-testbed';

export interface EnrichmentRates {
  attackSuspicious: number;
  benignSuspicious: number;
}

export const ENRICHMENT_SETTINGS = {
  informative: { attackSuspicious: 0.8, benignSuspicious: 0.05 },
  partial: { attackSuspicious: 0.55, benignSuspicious: 0.2 },
  uninformative: { attackSuspicious: 0.3, benignSuspicious: 0.3 },
} as const satisfies Record<string, EnrichmentRates>;

export type EnrichmentSetting = keyof typeof ENRICHMENT_SETTINGS;

export const ENRICHMENT_SETTING_NAMES = Object.keys(ENRICHMENT_SETTINGS) as EnrichmentSetting[];

export interface KnownRates {
  attackKnown: number;
  benignKnown: number;
}

export const KNOWN_TO_ORG_SETTINGS = {
  informative: { attackKnown: 0.2, benignKnown: 0.9 },
  partial: { attackKnown: 0.45, benignKnown: 0.75 },
  attackers_known: { attackKnown: 0.5, benignKnown: 0.9 },
  uninformative: { attackKnown: 0.6, benignKnown: 0.6 },
} as const satisfies Record<string, KnownRates>;

export type KnownToOrgSetting = keyof typeof KNOWN_TO_ORG_SETTINGS;

export const KNOWN_TO_ORG_SETTING_NAMES = Object.keys(KNOWN_TO_ORG_SETTINGS) as KnownToOrgSetting[];

const SUSPICIOUS_NETWORKS = ['hosting provider', 'anonymizing proxy', 'VPN exit node'] as const;
const ORDINARY_NETWORKS = ['corporate network', 'residential ISP', 'mobile carrier'] as const;

const unitOf = (key: string): number => parseInt(sha256(key).slice(0, 8), 16) / 0x100000000;

const pick = <T>(items: readonly T[], key: string): T =>
  items[Math.floor(unitOf(key) * items.length)];

export interface Enrichment {
  suspicious: boolean;
  networkType: string;
  reputation: string;
}

export const enrichmentOf = (record: CorpusRecord, setting: EnrichmentSetting): Enrichment => {
  const rates = ENRICHMENT_SETTINGS[setting];
  const rate = record.truth === 'attack' ? rates.attackSuspicious : rates.benignSuspicious;
  const suspicious = unitOf(`${setting}|suspicious|${record.scenarioId}`) < rate;
  return suspicious
    ? {
        suspicious,
        networkType: pick(SUSPICIOUS_NETWORKS, `${setting}|network|${record.id}`),
        reputation: 'seen in abuse reports',
      }
    : {
        suspicious,
        networkType: pick(ORDINARY_NETWORKS, `${setting}|network|${record.id}`),
        reputation: 'no abuse reports',
      };
};

export const enrichmentLinesOf = (
  record: CorpusRecord,
  setting: EnrichmentSetting
): Array<readonly [field: string, text: string]> => {
  if (record.alert['source.ip'] === undefined) return [];
  const { networkType, reputation } = enrichmentOf(record, setting);
  return [
    ['enrichment.source_ip.network_type', networkType],
    ['enrichment.source_ip.reputation', reputation],
  ];
};

const knownOf = (record: CorpusRecord, setting: KnownToOrgSetting, what: string): boolean => {
  const rates = KNOWN_TO_ORG_SETTINGS[setting];
  const rate = record.truth === 'attack' ? rates.attackKnown : rates.benignKnown;
  return unitOf(`${setting}|known|${what}|${record.scenarioId}`) < rate;
};

export const knownToOrgLinesOf = (
  record: CorpusRecord,
  setting: KnownToOrgSetting
): Array<readonly [field: string, text: string]> => [
  ...(record.alert['source.ip'] === undefined
    ? []
    : ([
        [
          'inventory.source_ip',
          knownOf(record, setting, 'address')
            ? 'known to the organisation'
            : 'not in the organisation inventory',
        ],
      ] as const)),
  ...(record.alert['user.name'] === undefined
    ? []
    : ([
        [
          'inventory.user',
          knownOf(record, setting, 'user')
            ? 'account in the identity directory'
            : 'not in the identity directory',
        ],
      ] as const)),
];
