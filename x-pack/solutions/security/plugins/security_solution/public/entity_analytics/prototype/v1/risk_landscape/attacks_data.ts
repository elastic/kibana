/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SpotlightEntity } from '../../../pages/risk_landscape/landscape_data';

export interface SpotlightAttack {
  id: string;
  title: string;
  /** Alerts the attack correlates. */
  alerts: number;
  latest: string;
}

/** The mock data has no attack discoveries, so they are made up here, like the original prototype's. */
const TITLES = [
  'Office macro → regsvr32 proxy execution',
  'Credential access after lateral movement',
  'Service account token theft → secrets access',
  'Privilege escalation via stolen admin session',
  'Data staging and exfiltration over HTTPS',
];

const DAY_MS = 24 * 3_600_000;

const hash = (key: string) => {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return h >>> 0;
};

/** How many investigations the entity is part of, made up as the attacks: the same entities have any. */
export const getInvestigationCount = (entity: SpotlightEntity): number =>
  getAttacks(entity).length ? 1 + (hash(`${entity.id}:investigations`) % 3) : 0;

/** Attacks the entity is part of: only high-risk entities with several alerts have any. */
export const getAttacks = (entity: SpotlightEntity): SpotlightAttack[] => {
  if (!['Critical', 'High'].includes(entity.level) || entity.alerts < 4) return [];
  const count = Math.min(4, Math.max(1, Math.round(entity.alerts / 4)));
  const start = hash(entity.id);
  const perAttack = Math.max(2, Math.round(entity.alerts / (count + 1)));
  return Array.from({ length: count }, (_, i) => ({
    id: `${entity.id}:attack:${i}`,
    title: TITLES[(start + i) % TITLES.length],
    alerts: perAttack + (i === 0 ? 1 : 0),
    latest: new Date(Date.now() - (i * 3 + 1) * DAY_MS).toISOString(),
  }));
};
