/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * EA vision prototype: what the Risk landscape spotlight shows for one entity, from the same
 * corpus the mock data loader puts in the entity store. The mock data has no relationships
 * between entities yet, so they are hard-coded below.
 */

import {
  firstSeenForIdentity,
  firstSeenForRecord,
} from '../../../../common/entity_analytics/ea_vision/corpus';
import {
  buildCorpusEntitiesWith,
  type GetEuid,
} from '../../../../common/entity_analytics/ea_vision/entities';
import { CRITICALITY_LEVEL_TITLE } from '../../components/asset_criticality/translations';
import { buildOverviewData, type OverviewEntity } from '../overview/overview_data';

export interface SpotlightRecord {
  id: string;
  /** EUID of the record's own entity. */
  euid: string;
  name: string;
  source: string;
  risk: number;
}

export interface SpotlightConnection {
  entity: SpotlightEntity;
  label: string;
}

export interface SpotlightEntity extends OverviewEntity {
  /** Identity id, or record id for entities that resolve from a single record. */
  key: string;
  records: SpotlightRecord[];
  firstSeen: string;
  lastSeen: string;
  isPrivileged: boolean;
}

export interface SpotlightData {
  entities: SpotlightEntity[];
  byId: Map<string, SpotlightEntity>;
  connectionsOf: (entity: SpotlightEntity) => SpotlightConnection[];
}

/** [from, to, label from `from`'s side, label from `to`'s side], by identity or record id. */
const RELATIONSHIPS: Array<[string, string, string, string]> = [
  ['rec-ad-un01', 'id-web-prod', 'Administers', 'Administered by'],
  ['rec-ad-un01', 'rec-ep-un02', 'Accesses frequently', 'Accessed frequently by'],
  ['rec-ad-un01', 'id-db-core', 'Accesses frequently', 'Accessed frequently by'],
  ['id-amber', 'id-web-prod', 'Accesses frequently', 'Accessed frequently by'],
  ['id-amber', 'id-vpn-gw', 'Communicates with', 'Communicates with'],
  ['id-amber', 'id-svc-ci', 'Owns', 'Owned by'],
  ['id-svc-ci', 'id-build-runner', 'Communicates with', 'Communicates with'],
  ['id-svc-ci', 'id-web-prod', 'Administers', 'Administered by'],
  ['rec-ep-un02', 'id-web-prod', 'Communicates with', 'Communicates with'],
  ['id-james', 'id-db-core', 'Administers', 'Administered by'],
  ['id-james', 'id-vpn-gw', 'Accesses frequently', 'Accessed frequently by'],
  ['id-james', 'id-maria', 'Supervises', 'Supervised by'],
  ['id-maria', 'id-kiosk', 'Accesses frequently', 'Accessed frequently by'],
  ['id-maria', 'id-print-srv', 'Accesses frequently', 'Accessed frequently by'],
  ['id-svc-backup', 'id-db-core', 'Communicates with', 'Communicates with'],
  ['id-svc-backup', 'id-print-srv', 'Communicates with', 'Communicates with'],
  ['id-liam', 'id-vpn-gw', 'Accesses frequently', 'Accessed frequently by'],
  ['id-liam', 'id-build-runner', 'Administers', 'Administered by'],
  ['id-liam', 'id-svc-backup', 'Owns', 'Owned by'],
  ['rec-ad-un03', 'id-print-srv', 'Communicates with', 'Communicates with'],
  ['rec-okta-un04', 'id-vpn-gw', 'Accesses frequently', 'Accessed frequently by'],
  ['rec-net-un05', 'id-iot-sensor', 'Communicates with', 'Communicates with'],
  ['id-sofia', 'id-print-srv', 'Accesses frequently', 'Accessed frequently by'],
  ['id-sofia', 'id-svc-report', 'Owns', 'Owned by'],
  ['id-svc-report', 'id-db-core', 'Communicates with', 'Communicates with'],
  ['id-tomas', 'id-kiosk', 'Accesses frequently', 'Accessed frequently by'],
  ['id-eva', 'id-print-srv', 'Accesses frequently', 'Accessed frequently by'],
  ['id-noah', 'id-kiosk', 'Accesses frequently', 'Accessed frequently by'],
];

export const buildSpotlightData = (getEuid: GetEuid): SpotlightData => {
  const corpus = buildCorpusEntitiesWith(getEuid);
  const overview = new Map(buildOverviewData(getEuid).entities.map((e) => [e.id, e]));
  const entities = corpus
    .filter(({ resolvedTo }) => !resolvedTo)
    .map(({ record, identity, entityId }): SpotlightEntity => {
      const group = identity ? corpus.filter((c) => c.identity?.id === identity.id) : [];
      return {
        ...(overview.get(entityId) as OverviewEntity),
        key: identity?.id ?? record.id,
        records: (group.length ? group : [{ record, entityId }])
          .map((c) => ({
            id: c.record.id,
            euid: c.entityId,
            name: c.record.name,
            source: c.record.source,
            risk: c.record.riskScore,
          }))
          .sort((a, b) => b.risk - a.risk),
        firstSeen: identity ? firstSeenForIdentity(identity.id) : firstSeenForRecord(record),
        lastSeen: identity?.lastSeen ?? record.lastSeen,
        isPrivileged: identity?.isPrivileged ?? false,
      };
    });
  const byKey = new Map(entities.map((e) => [e.key, e]));
  const connectionsOf = (entity: SpotlightEntity) =>
    RELATIONSHIPS.flatMap(([from, to, label, inverse]) => {
      const other =
        from === entity.key ? byKey.get(to) : to === entity.key ? byKey.get(from) : null;
      return other ? [{ entity: other, label: from === entity.key ? label : inverse }] : [];
    }).sort((a, b) => b.entity.risk - a.entity.risk);
  return { entities, byId: new Map(entities.map((e) => [e.id, e])), connectionsOf };
};

const DAY_MS = 24 * 3_600_000;
const isHigh = (risk: number) => risk >= 70;

/** The Needs attention signals the entity matches (same rules as the All entities tiles). */
export const getAttentionReasons = (entity: SpotlightEntity): string[] => {
  if (Date.now() - Date.parse(entity.lastSeen) > DAY_MS) return [];
  return [
    entity.alerts > 0 && isHigh(entity.risk) ? 'Severely alerting' : '',
    isHigh(entity.risk) && !isHigh(entity.risk - entity.delta24h) ? 'Newly high-risk' : '',
    entity.delta24h >= 10 ? 'Risk mover' : '',
    entity.watchlists.length && entity.alerts > 0 ? 'Watchlisted & alerting' : '',
  ].filter(Boolean);
};

const CRITICALITY_CONTRIBUTION: Record<string, number> = {
  extreme_impact: 12,
  high_impact: 8,
  medium_impact: 4,
  low_impact: 2,
};

export interface RiskContribution {
  id: 'alerts' | 'criticality' | 'watchlists';
  label: string;
  value: number;
}

/** The same split the entity flyout's Risk contributions shows (see the mock data loader). */
export const getRiskContributions = (entity: SpotlightEntity): RiskContribution[] => {
  const scale = Math.min(1, entity.risk / 60);
  const criticality = (CRITICALITY_CONTRIBUTION[entity.criticality] ?? 0) * scale;
  const watchlists = 5 * scale * entity.watchlists.length;
  return [
    {
      id: 'alerts' as const,
      label: 'Alerts',
      value: Math.max(0, entity.risk - criticality - watchlists),
    },
    { id: 'criticality' as const, label: 'Asset criticality', value: criticality },
    { id: 'watchlists' as const, label: 'Watchlists', value: watchlists },
  ].filter(({ value }) => value > 0);
};

/** Templated stand-in for the AI summary. */
export const getAiSummary = (
  entity: SpotlightEntity,
  topRule: { name: string; severity: string } | undefined,
  alertCount: number
): string => {
  if (entity.level === 'Unknown') {
    return `${entity.name} has no risk score yet. Nothing about it needs attention right now; review its connections if it shows up in an investigation.`;
  }
  const out = [
    `${entity.name} is ${entity.level.toLowerCase()} risk${
      entity.delta24h >= 1 ? `, up ${entity.delta24h.toFixed(1)} in the last 24 hours` : ''
    }.`,
  ];
  if (alertCount) {
    out.push(
      `Most of it comes from ${alertCount} open alert${alertCount === 1 ? '' : 's'}${
        topRule ? `, led by “${topRule.name}”` : ''
      }.`
    );
  }
  if (entity.records.length > 1) {
    out.push(`It resolves from ${entity.records.length} identity records.`);
  }
  const stakes = [
    entity.criticality !== 'unassigned'
      ? `a ${CRITICALITY_LEVEL_TITLE[entity.criticality].toLowerCase()} asset`
      : '',
    entity.watchlists.length ? `on the ${entity.watchlists[0]} watchlist` : '',
  ].filter(Boolean);
  if (stakes.length) out.push(`It is ${stakes.join(' and ')}, which raises the stakes.`);
  out.push(
    topRule
      ? `Start with the ${topRule.severity}-severity alerts, then look at what it connects to.`
      : 'Review what it connects to for anything unusual.'
  );
  return out.join(' ');
};

const REVIEWED_KEY = 'securitySolution.entityAnalytics.reviewedEntities';

export const toggleReviewed = (id: string): Set<string> => {
  let ids: Set<string>;
  try {
    ids = new Set(JSON.parse(window.localStorage.getItem(REVIEWED_KEY) ?? '[]'));
  } catch {
    ids = new Set();
  }
  if (ids.has(id)) ids.delete(id);
  else ids.add(id);
  window.localStorage.setItem(REVIEWED_KEY, JSON.stringify([...ids]));
  return ids;
};
