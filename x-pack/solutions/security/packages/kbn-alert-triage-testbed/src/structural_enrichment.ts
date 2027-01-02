/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { sha256 } from './canonical';
import type { Fields, PackScenario } from './pack';

export const MANAGED_ADDRESS_FIELD = 'network_enrichment.source_ip.managed';
export const CRITICALITY_FIELD = 'user.asset.criticality';
export const RISK_FIELD = 'user.risk.calculated_level';
export const GROUPS_FIELD = 'user.group.name';

export type EnrichmentClass = 'attack' | 'hard_benign' | 'routine';

interface ClassRates {
  unmanaged: number;
  highCriticality: number;
  highRisk: number;
}

export const ENRICHMENT_RATES: Record<EnrichmentClass, ClassRates> = {
  attack: { unmanaged: 0.75, highCriticality: 0.4, highRisk: 0.4 },
  hard_benign: { unmanaged: 0.5, highCriticality: 0.35, highRisk: 0.3 },
  routine: { unmanaged: 0.25, highCriticality: 0.3, highRisk: 0.2 },
};

const LOW_CRITICALITY = ['low_impact', 'medium_impact'];
const HIGH_CRITICALITY = ['high_impact', 'extreme_impact'];
const LOW_RISK = ['Unknown', 'Low', 'Moderate'];
const HIGH_RISK = ['High', 'Critical'];
const GROUP_SETS = [
  ['Everyone', 'Engineering'],
  ['Everyone', 'Operations'],
  ['Everyone', 'Finance'],
  ['Everyone', 'Platform', 'Admins'],
];

export const enrichmentClassOf = (scenario: PackScenario): EnrichmentClass => {
  if (scenario.truth === 'attack') return 'attack';
  return scenario.twinClass === 'routine' || scenario.variantKind === 'routine_template'
    ? 'routine'
    : 'hard_benign';
};

const unitOf = (key: string, part: string): number =>
  parseInt(sha256(`enrich:${part}:${key}`).slice(0, 8), 16) / 0x100000000;

const pick = <T>(options: T[], unit: number): T => options[Math.floor(unit * options.length)];

export const structuralEnrichmentOf = (
  fields: Fields,
  scenario: PackScenario,
  key: string
): Fields => {
  const rates = ENRICHMENT_RATES[enrichmentClassOf(scenario)];
  const extra: Fields = {
    [CRITICALITY_FIELD]: pick(
      unitOf(key, 'criticality') < rates.highCriticality ? HIGH_CRITICALITY : LOW_CRITICALITY,
      unitOf(key, 'criticality-pick')
    ),
    [RISK_FIELD]: pick(
      unitOf(key, 'risk') < rates.highRisk ? HIGH_RISK : LOW_RISK,
      unitOf(key, 'risk-pick')
    ),
    [GROUPS_FIELD]: pick(GROUP_SETS, unitOf(key, 'groups')),
    ...(fields['source.ip'] === undefined
      ? {}
      : { [MANAGED_ADDRESS_FIELD]: unitOf(key, 'managed') >= rates.unmanaged }),
  };
  return Object.fromEntries(Object.entries(extra).filter(([field]) => fields[field] === undefined));
};
