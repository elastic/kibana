/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { getEuidFromObjectForSearch } from '@kbn/entity-store/common/domain/euid';
import { getBuiltInEntityDefinition } from '@kbn/entity-store/common/euid_helpers';
import { getRiskLevel } from '../../common/entity_analytics/risk_engine/risk_levels';
import type { FaceliftIdentity, FaceliftRawRecord } from './corpus';
import {
  IDENTITIES,
  IDENTITY_BY_ID,
  RAW_RECORDS,
  firstSeenForRecord,
  lastAlertForRecord,
  primaryRecordForIdentity,
  watchlistsForIdentity,
  watchlistsForRecord,
} from './corpus';

type StoreEntityType = 'user' | 'host' | 'service';
type Severity = 'critical' | 'high' | 'medium' | 'low';
type Doc = Record<string, unknown>;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** Risk history spans twice the longest range (30d), so every tile can show its sparkline. */
export const RISK_HISTORY_DAYS = 62;
/** Every 2h, offset by 1h, so each range's 2h boundary window (24h, 7d, 30d ago) holds a score. */
const RISK_HISTORY_STEP_HOURS = 2;

/** `entity.source` and user namespace per corpus source label. */
const SOURCE_TOKEN: Record<string, string> = {
  AD: 'active_directory',
  Okta: 'okta',
  Workday: 'workday',
  'Entra ID': 'entra_id',
  Endpoint: 'endpoint',
  CrowdStrike: 'crowdstrike',
  Network: 'network',
};

/** `event.module` that makes the store derive the same user namespace from an alert. */
const USER_EVENT_MODULE: Record<string, string> = {
  AD: 'entityanalytics_ad',
  Okta: 'okta',
  Workday: 'workday',
  'Entra ID': 'entityanalytics_entra_id',
};

const ENTITY_TYPE_LABEL: Record<StoreEntityType, string> = {
  user: 'Identity',
  host: 'Host',
  service: 'Service',
};

/** Deterministic 0–1 value per key, so every load builds the same corpus. */
const seeded = (key: string): number =>
  parseInt(createHash('sha256').update(key).digest('hex').slice(0, 8), 16) / 0xffffffff;

const clampScore = (score: number) => Math.min(99.5, Math.max(1, score));
const round1 = (value: number) => Math.round(value * 10) / 10;

/** Raw risk scores sum the weighted alert risk; the normalized score is roughly 0.4× of it. */
const toRisk = (norm: number) => ({
  calculated_score_norm: round1(norm),
  calculated_score: round1(norm * 2.6),
  calculated_level: getRiskLevel(norm),
});

const stripDomain = (name: string) => name.replace(/^.*\\/, '');

const identityFieldsFor = (record: FaceliftRawRecord): Doc => {
  const type = record.entityType as StoreEntityType;
  if (type === 'host') {
    return { host: { id: record.entityId, name: record.name, domain: record.domain } };
  }
  if (type === 'service') {
    return { service: { name: record.name } };
  }
  switch (record.source) {
    case 'AD':
      return {
        user: { name: stripDomain(record.name), domain: record.domain, id: record.entityId },
      };
    case 'Workday':
      return { user: { name: record.name.replace(/ \(\d+\)$/, ''), id: record.entityId } };
    default:
      return {
        user: { name: record.name.split('@')[0], email: record.name, id: record.entityId },
      };
  }
};

/** The store derives a user's namespace from `event.module`; other modules pass through as-is. */
const eventModuleFor = (record: FaceliftRawRecord): string =>
  USER_EVENT_MODULE[record.source] ?? SOURCE_TOKEN[record.source] ?? record.source.toLowerCase();

const eventFieldsFor = (record: FaceliftRawRecord): Doc =>
  record.entityType === 'user' ? { event: { module: eventModuleFor(record) } } : {};

/** The record's EUID, as the store computes it from the identity fields. */
const entityIdFor = (record: FaceliftRawRecord): string => {
  const type = record.entityType as StoreEntityType;
  const doc = { ...identityFieldsFor(record), ...eventFieldsFor(record) };
  const euid = getEuidFromObjectForSearch(getBuiltInEntityDefinition(type), doc);
  return euid ?? `${type}:${record.entityId}`;
};

export interface CorpusEntity {
  record: FaceliftRawRecord;
  type: StoreEntityType;
  entityId: string;
  /** The group this record belongs to, if any. */
  identity?: FaceliftIdentity;
  /** True for the group's main entity: it holds the group's (resolution) risk. */
  isMain: boolean;
  /** The main entity's id, on the group's other records. */
  resolvedTo?: string;
}

export const buildCorpusEntities = (): CorpusEntity[] => {
  const mainRecordIds = new Map(
    IDENTITIES.map((identity) => [identity.id, primaryRecordForIdentity(identity.id)?.id])
  );
  const entityIds = new Map(RAW_RECORDS.map((record) => [record.id, entityIdFor(record)]));
  return RAW_RECORDS.map((record) => {
    const identity = record.resolvedTo ? IDENTITY_BY_ID[record.resolvedTo] : undefined;
    const mainRecordId = identity ? mainRecordIds.get(identity.id) : undefined;
    const isMain = mainRecordId === record.id;
    return {
      record,
      type: record.entityType as StoreEntityType,
      entityId: entityIds.get(record.id) as string,
      identity,
      isMain,
      resolvedTo: identity && !isMain && mainRecordId ? entityIds.get(mainRecordId) : undefined,
    };
  });
};

/** The Entity Store v2 latest document of a corpus record. */
export const toEntityDoc = (
  { record, type, entityId, identity, isMain, resolvedTo }: CorpusEntity,
  watchlistIds: Record<string, string>
): Doc => {
  const watchlists = watchlistsForRecord(record)
    .map((name) => watchlistIds[name])
    .filter(Boolean);
  const identityFields = identityFieldsFor(record);
  const resolution = isMain
    ? { resolution: { risk: toRisk(identity?.riskScore ?? record.riskScore) } }
    : resolvedTo
    ? { resolution: { resolved_to: resolvedTo } }
    : undefined;
  return {
    '@timestamp': record.lastSeen,
    ...identityFields,
    entity: {
      id: entityId,
      name: record.name,
      type: ENTITY_TYPE_LABEL[type],
      EngineMetadata: { Type: type },
      ...(type === 'user' ? { namespace: SOURCE_TOKEN[record.source] } : {}),
      source: [SOURCE_TOKEN[record.source] ?? record.source.toLowerCase()],
      lifecycle: { first_seen: firstSeenForRecord(record), last_seen: record.lastSeen },
      risk: toRisk(record.riskScore),
      ...(watchlists.length ? { attributes: { watchlists } } : {}),
      ...(resolution ? { relationships: resolution } : {}),
    },
    ...(record.criticality !== 'unassigned' ? { asset: { criticality: record.criticality } } : {}),
  };
};

interface RuleSeed {
  name: string;
  tactic: [id: string, name: string];
  technique: [id: string, name: string];
  reason: (subject: string) => string;
}

const RULES: Record<StoreEntityType, RuleSeed[]> = {
  user: [
    {
      name: 'Okta MFA push fatigue',
      tactic: ['TA0006', 'Credential Access'],
      technique: ['T1621', 'Multi-Factor Authentication Request Generation'],
      reason: (s) => `Repeated MFA push requests denied by ${s}, then one approved`,
    },
    {
      name: 'User added to privileged group',
      tactic: ['TA0004', 'Privilege Escalation'],
      technique: ['T1098', 'Account Manipulation'],
      reason: (s) => `${s} was added to Domain Admins outside a change window`,
    },
    {
      name: 'Login from impossible travel location',
      tactic: ['TA0001', 'Initial Access'],
      technique: ['T1078', 'Valid Accounts'],
      reason: (s) => `${s} logged in from two countries 40 minutes apart`,
    },
    {
      name: 'Unusual LSASS memory access',
      tactic: ['TA0006', 'Credential Access'],
      technique: ['T1003', 'OS Credential Dumping'],
      reason: (s) => `A process run by ${s} read LSASS memory`,
    },
    {
      name: 'Mass file download from SharePoint',
      tactic: ['TA0010', 'Exfiltration'],
      technique: ['T1567', 'Exfiltration Over Web Service'],
      reason: (s) => `${s} downloaded 1,240 files in 9 minutes`,
    },
  ],
  host: [
    {
      name: 'Malicious PowerShell execution',
      tactic: ['TA0002', 'Execution'],
      technique: ['T1059', 'Command and Scripting Interpreter'],
      reason: (s) => `Encoded PowerShell command executed on ${s}`,
    },
    {
      name: 'Credential dumping tool detected',
      tactic: ['TA0006', 'Credential Access'],
      technique: ['T1003', 'OS Credential Dumping'],
      reason: (s) => `Mimikatz-like behavior detected on ${s}`,
    },
    {
      name: 'Outbound connection to rare domain',
      tactic: ['TA0011', 'Command and Control'],
      technique: ['T1071', 'Application Layer Protocol'],
      reason: (s) => `${s} connected to a domain first seen 2 hours ago`,
    },
    {
      name: 'Lateral movement via SMB',
      tactic: ['TA0008', 'Lateral Movement'],
      technique: ['T1021', 'Remote Services'],
      reason: (s) => `${s} opened admin shares on 6 hosts`,
    },
    {
      name: 'Ransomware behavior detected',
      tactic: ['TA0040', 'Impact'],
      technique: ['T1486', 'Data Encrypted for Impact'],
      reason: (s) => `Rapid file renames with a new extension on ${s}`,
    },
  ],
  service: [
    {
      name: 'Service account interactive logon',
      tactic: ['TA0001', 'Initial Access'],
      technique: ['T1078', 'Valid Accounts'],
      reason: (s) => `${s} logged on interactively`,
    },
    {
      name: 'API token used from new ASN',
      tactic: ['TA0006', 'Credential Access'],
      technique: ['T1528', 'Steal Application Access Token'],
      reason: (s) => `A token of ${s} was used from an unseen network`,
    },
    {
      name: 'Unusual cloud API calls by service account',
      tactic: ['TA0007', 'Discovery'],
      technique: ['T1526', 'Cloud Service Discovery'],
      reason: (s) => `${s} listed 30 storage buckets it never touched before`,
    },
  ],
};

const RISK_SCORE_BY_SEVERITY: Record<Severity, number> = {
  critical: 99,
  high: 73,
  medium: 47,
  low: 21,
};

/** The most severe alerts come first, so the latest alert carries the record's worst severity. */
const severitiesFor = (riskScore: number, count: number): Severity[] => {
  const pattern: Severity[] =
    riskScore >= 90
      ? ['critical', 'high', 'critical', 'medium', 'high']
      : riskScore >= 70
      ? ['high', 'medium', 'high', 'low', 'medium']
      : riskScore >= 40
      ? ['medium', 'low', 'medium']
      : ['low'];
  return Array.from({ length: count }, (_, i) => pattern[i % pattern.length]);
};

const uuidFor = (key: string): string => {
  const hex = createHash('sha256').update(key).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(
    16,
    20
  )}-${hex.slice(20, 32)}`;
};

const alertIdentityFields = ({ record }: CorpusEntity): Doc => {
  const fields = identityFieldsFor(record);
  return { ...fields, ...eventFieldsFor(record) };
};

const toAlertDoc = (
  entity: CorpusEntity,
  rule: RuleSeed,
  severity: Severity,
  timestamp: string,
  status: 'open' | 'acknowledged' | 'closed',
  key: string,
  spaceId: string
): Doc => {
  const ruleUuid = uuidFor(`rule:${rule.name}`);
  const riskScore = RISK_SCORE_BY_SEVERITY[severity];
  return {
    '@timestamp': timestamp,
    ...alertIdentityFields(entity),
    'event.kind': 'signal',
    'kibana.space_ids': [spaceId],
    'kibana.alert.uuid': uuidFor(key),
    'kibana.alert.entity.id': entity.entityId,
    'kibana.alert.start': timestamp,
    'kibana.alert.original_time': timestamp,
    'kibana.alert.status': status === 'closed' ? 'recovered' : 'active',
    'kibana.alert.workflow_status': status,
    'kibana.alert.severity': severity,
    'kibana.alert.risk_score': riskScore,
    'kibana.alert.reason': rule.reason(entity.record.name),
    'kibana.alert.depth': 1,
    'kibana.alert.rule.name': rule.name,
    'kibana.alert.rule.uuid': ruleUuid,
    'kibana.alert.rule.rule_id': ruleUuid,
    'kibana.alert.rule.type': 'query',
    'kibana.alert.rule.rule_type_id': 'siem.queryRule',
    'kibana.alert.rule.category': 'Custom Query Rule',
    'kibana.alert.rule.consumer': 'siem',
    'kibana.alert.rule.producer': 'siem',
    'kibana.alert.rule.enabled': true,
    'kibana.alert.rule.severity': severity,
    'kibana.alert.rule.risk_score': riskScore,
    'kibana.alert.rule.description': `EA vision prototype rule: ${rule.name}`,
    'kibana.alert.rule.threat': [
      {
        framework: 'MITRE ATT&CK',
        tactic: {
          id: rule.tactic[0],
          name: rule.tactic[1],
          reference: `https://attack.mitre.org/tactics/${rule.tactic[0]}/`,
        },
        technique: [
          {
            id: rule.technique[0],
            name: rule.technique[1],
            reference: `https://attack.mitre.org/techniques/${rule.technique[0]}/`,
          },
        ],
      },
    ],
  };
};

/**
 * The record's open alerts end at its last alert, most severe first, and spread back over the
 * previous days. Each alerting record also has two closed alerts about 60 days ago, so the alert
 * history reaches back twice the longest range and the alert tiles show their sparklines.
 */
export const toAlertDocs = (entity: CorpusEntity, now: number, spaceId: string): Doc[] => {
  const { record, type } = entity;
  const lastAlert = lastAlertForRecord(record);
  if (!lastAlert) return [];
  const rules = RULES[type];
  const lastAlertMs = Date.parse(lastAlert);
  const triaged = Boolean(entity.identity && entity.identity.isUntriaged === false);
  const open = severitiesFor(record.riskScore, record.alerts).map((severity, i) => {
    const gapHours = i === 0 ? 0 : 3 + seeded(`${record.id}:gap:${i}`) * 30;
    const offsetMs = i === 0 ? 0 : (i * 6 + gapHours) * HOUR_MS;
    const timestamp = new Date(Math.max(lastAlertMs - offsetMs, now - 25 * DAY_MS)).toISOString();
    const rule = rules[Math.floor(seeded(`${record.id}:rule:${i}`) * rules.length)];
    const status = triaged && i % 3 === 2 ? 'acknowledged' : 'open';
    return toAlertDoc(entity, rule, severity, timestamp, status, `${record.id}:${i}`, spaceId);
  });
  const history = [0, 1].map((i) =>
    toAlertDoc(
      entity,
      rules[i % rules.length],
      'medium',
      new Date(now - (61 + i * 2) * DAY_MS).toISOString(),
      'closed',
      `${record.id}:history:${i}`,
      spaceId
    )
  );
  return [...open, ...history];
};

/**
 * Score `hoursAgo` hours before now: the current score now, `score - delta24h` a day ago, and a
 * slow drift with a little noise before that.
 */
const scoreAt = (key: string, score: number, delta24h: number, hoursAgo: number): number => {
  const yesterday = score - delta24h;
  if (hoursAgo <= 24) return clampScore(score - (delta24h * hoursAgo) / 24);
  const drift = (seeded(`${key}:drift`) - 0.35) * 18;
  const progress = Math.min(1, (hoursAgo - 24) / ((RISK_HISTORY_DAYS - 1) * 24));
  const noise = (seeded(`${key}:noise:${Math.round(hoursAgo)}`) - 0.5) * 3;
  return clampScore(yesterday - drift * progress + noise * progress);
};

const CRITICALITY_CONTRIBUTION: Record<string, number> = {
  extreme_impact: 12,
  high_impact: 8,
  medium_impact: 4,
  low_impact: 2,
};
const WATCHLIST_CONTRIBUTION = 5;

interface RiskInputs {
  alerts: number;
  criticality: string;
  watchlistIds: string[];
}

/**
 * Splits a normalized score into what the flyout's "Risk contributions" table shows: alerts carry
 * the bulk, asset criticality and each watchlist add a share that grows with the score.
 */
const riskBreakdown = (norm: number, { alerts, criticality, watchlistIds }: RiskInputs): Doc => {
  const scale = Math.min(1, norm / 60);
  const criticalityContribution = round1((CRITICALITY_CONTRIBUTION[criticality] ?? 0) * scale);
  const watchlistContribution = round1(WATCHLIST_CONTRIBUTION * scale);
  const modifiers = [
    ...(criticalityContribution
      ? [
          {
            type: 'asset_criticality',
            modifier_value: CRITICALITY_CONTRIBUTION[criticality] / 4,
            contribution: criticalityContribution,
            metadata: { criticality_level: criticality },
          },
        ]
      : []),
    ...watchlistIds.map((watchlistId) => ({
      type: 'watchlist',
      subtype: watchlistId,
      modifier_value: 1.2,
      contribution: watchlistContribution,
      metadata: { watchlist_id: watchlistId },
    })),
  ];
  const modifiersTotal = modifiers.reduce((sum, { contribution }) => sum + contribution, 0);
  return {
    category_1_score: round1(Math.max(0, norm - modifiersTotal)),
    category_1_count: alerts,
    ...(criticalityContribution ? { category_2_score: criticalityContribution } : {}),
    modifiers,
  };
};

const toRiskHistoryDoc = (
  entity: CorpusEntity,
  timestampMs: number,
  norm: number,
  scoreType: 'base' | 'resolution',
  inputs: RiskInputs
): Doc => ({
  '@timestamp': new Date(timestampMs).toISOString(),
  [entity.type]: {
    name: entity.record.name,
    risk: {
      id_field: 'entity.id',
      id_value: entity.entityId,
      score_type: scoreType,
      ...toRisk(norm),
      ...riskBreakdown(norm, inputs),
    },
  },
});

const toWatchlistIds = (names: string[], watchlistIds: Record<string, string>) =>
  names.map((name) => watchlistIds[name]).filter(Boolean);

/** Base score history for every record, and resolution score history for each main entity. */
export const toRiskHistoryDocs = (
  entity: CorpusEntity,
  now: number,
  watchlistIds: Record<string, string>
): Doc[] => {
  const { record, identity, isMain } = entity;
  const baseInputs: RiskInputs = {
    alerts: record.alerts,
    criticality: record.criticality,
    watchlistIds: toWatchlistIds(watchlistsForRecord(record), watchlistIds),
  };
  const resolutionInputs: RiskInputs | undefined = identity && {
    alerts: identity.alerts,
    criticality: identity.criticality,
    watchlistIds: toWatchlistIds(watchlistsForIdentity(identity.id), watchlistIds),
  };
  const steps = (RISK_HISTORY_DAYS * 24) / RISK_HISTORY_STEP_HOURS;
  const docs: Doc[] = [];
  for (let step = 0; step < steps; step++) {
    const hoursAgo = step * RISK_HISTORY_STEP_HOURS;
    const timestampMs = now - (hoursAgo + 1) * HOUR_MS;
    docs.push(
      toRiskHistoryDoc(
        entity,
        timestampMs,
        scoreAt(record.id, record.riskScore, record.riskDelta24h, hoursAgo),
        'base',
        baseInputs
      )
    );
    if (isMain && identity && resolutionInputs) {
      docs.push(
        toRiskHistoryDoc(
          entity,
          timestampMs,
          scoreAt(identity.id, identity.riskScore, identity.riskDelta24h, hoursAgo),
          'resolution',
          resolutionInputs
        )
      );
    }
  }
  return docs;
};
