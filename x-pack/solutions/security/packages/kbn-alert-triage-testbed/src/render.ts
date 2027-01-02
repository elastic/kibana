/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { hashOf, sha256 } from './canonical';
import { buildEvent } from './event_builders';
import { neutralFields } from './neutral';
import type { Fields, PackScenario } from './pack';
import { PACK_LABEL } from './pack';
import { earlierOffsetsOf } from './recurrence';
import type { RecurrenceProfile } from './recurrence';
import { assignSplit } from './split';
import { structuralEnrichmentOf } from './structural_enrichment';
import type { CorpusRecord, MitreEntry, Occurrence, RuleContext } from './schema';

export const BASE_DAY_MS = Date.UTC(2026, 11, 1);
export const DAY_MS = 24 * 60 * 60 * 1000;
const SPREAD_DAYS = 14;
const HISTORY_OFFSET_DAYS = 200;
const HISTORY_SPREAD_DAYS = 30;

export interface PlannedRecord {
  key: string;
  scenario: PackScenario;
  variantIndex: number;
  fields: Fields;
  timestamp: string;
  events: Array<Record<string, unknown>>;
  attribution?: string;
  enrichment?: Fields;
  occurrence?: Occurrence;
}

export const isEarlierOccurrence = (entry: PlannedRecord): boolean =>
  entry.occurrence !== undefined && entry.occurrence.index < entry.occurrence.total - 1;

const CROSSED_HOUR_SHARE = 0.35;
const BUSINESS_HOURS = [9, 10, 11, 13, 14, 15, 16];
const NIGHT_HOURS = [22, 23, 0, 1, 2, 3, 4, 5];

const hourOf = (key: string, scenario: PackScenario): number => {
  const digest = parseInt(sha256(`hour:${key}`).slice(0, 8), 16);
  if (scenario.fixedKeys) return digest % 24;
  if (digest / 0x100000000 >= CROSSED_HOUR_SHARE) return scenario.hour;
  const pool = scenario.truth === 'attack' ? BUSINESS_HOURS : NIGHT_HOURS;
  return pool[digest % pool.length];
};

const timestampOf = (key: string, hour: number): string => {
  const digest = parseInt(sha256(key).slice(0, 8), 16);
  const day = digest % SPREAD_DAYS;
  const minute = Math.floor(digest / SPREAD_DAYS) % 60;
  const second = Math.floor(digest / (SPREAD_DAYS * 60)) % 60;
  return new Date(
    BASE_DAY_MS + day * DAY_MS + hour * 3600000 + minute * 60000 + second * 1000
  ).toISOString();
};

const historyTimestampOf = (key: string, hour: number): string => {
  const digest = parseInt(sha256(`history:${key}`).slice(0, 8), 16);
  const day = digest % HISTORY_SPREAD_DAYS;
  return new Date(
    BASE_DAY_MS - HISTORY_OFFSET_DAYS * DAY_MS + day * DAY_MS + hour * 3600000
  ).toISOString();
};

const substituteIndex = (fields: Fields, index: number): Fields =>
  Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [
      key,
      typeof value === 'string' ? value.replaceAll('{i}', String(index + 1)) : value,
    ])
  );

const repeatedFields = (scenario: PackScenario, fields: Fields, slot: number, n: number): Fields =>
  scenario.repeatFields
    ? {
        ...fields,
        ...Object.fromEntries(
          Object.entries(scenario.repeatFields).map(([field, value]) => [
            field,
            typeof value === 'string'
              ? value
                  .replaceAll('{value}', String(fields[field]))
                  .replaceAll('{slot}', String(slot))
                  .replaceAll('{n}', String(n))
              : value,
          ])
        ),
      }
    : fields;

const burstEvents = (
  scenario: PackScenario,
  fields: Fields,
  key: string,
  start: string
): Array<Record<string, unknown>> => {
  const { count = 1, spreadSeconds = 0, cycle = {} } = scenario.burst ?? {};
  const cycledAt = (index: number): Fields =>
    Object.fromEntries(
      Object.entries(cycle).map(([field, values]) => [field, values[index % values.length]])
    );
  return Array.from({ length: count }, (_, index) =>
    buildEvent(
      scenario.builder,
      substituteIndex({ ...fields, ...cycledAt(index) }, index),
      new Date(
        Date.parse(start) + Math.floor((index * spreadSeconds) / count) * 1000
      ).toISOString(),
      key,
      PACK_LABEL
    )
  );
};

const slotsOf = (scenarios: PackScenario[]): Map<string, number> => {
  const next = new Map<string, number>();
  const slots = new Map<string, number>();
  for (const scenario of scenarios) {
    scenario.variants.forEach((_, variantIndex) => {
      const slot = next.get(scenario.rule.ruleId) ?? 0;
      next.set(scenario.rule.ruleId, slot + 1);
      slots.set(`${scenario.id}#${variantIndex}`, slot);
    });
  }
  return slots;
};

const ownerOf = (key: string): string => key.replace(/~r\d+$/, '');

export interface PlanOptions {
  enrichment?: boolean;
  recurrence?: { profile: RecurrenceProfile; seed: string };
}

export const planRecords = (
  scenarios: PackScenario[],
  options: PlanOptions = {}
): PlannedRecord[] => {
  const slots = slotsOf(scenarios);
  const planned = scenarios.flatMap((scenario) =>
    scenario.variants.flatMap((variant, variantIndex): PlannedRecord[] => {
      const key = `${scenario.id}#${variantIndex}`;
      const merged = { ...scenario.fields, ...variant };
      const neutral = scenario.fixedKeys
        ? neutralFields(merged, scenario.rule.ruleId, slots.get(key) ?? 0, scenario.fixedKeys)
        : merged;
      const enrichment = options.enrichment
        ? structuralEnrichmentOf(neutral, scenario, key)
        : undefined;
      const fields = enrichment ? { ...neutral, ...enrichment } : neutral;
      const timestamp = timestampOf(key, hourOf(key, scenario));
      const history = scenario.history?.[variantIndex];
      const attribution = scenario.attributeBy ? String(fields[scenario.attributeBy]) : undefined;
      const offsets = options.recurrence
        ? earlierOffsetsOf(options.recurrence.profile, options.recurrence.seed, scenario)
        : [];
      const total = offsets.length + 1;
      const earlier = offsets.map((days, index): PlannedRecord => {
        const earlierKey = `${key}~r${index}`;
        const earlierTimestamp = new Date(Date.parse(timestamp) - days * DAY_MS).toISOString();
        const earlierFields = repeatedFields(scenario, fields, slots.get(key) ?? 0, index + 1);
        return {
          key: earlierKey,
          scenario,
          variantIndex,
          fields: earlierFields,
          timestamp: earlierTimestamp,
          attribution: scenario.attributeBy
            ? String(earlierFields[scenario.attributeBy])
            : undefined,
          occurrence: { index, total },
          events: burstEvents(scenario, earlierFields, earlierKey, earlierTimestamp),
        };
      });
      const primary: PlannedRecord = {
        key,
        scenario,
        variantIndex,
        fields,
        timestamp,
        attribution,
        ...(enrichment ? { enrichment } : {}),
        ...(total > 1 ? { occurrence: { index: total - 1, total } } : {}),
        events: [
          ...(history
            ? [
                buildEvent(
                  scenario.builder,
                  { ...fields, ...history },
                  historyTimestampOf(key, scenario.hour),
                  `${key}~history`,
                  PACK_LABEL
                ),
              ]
            : []),
          ...burstEvents(scenario, fields, key, timestamp),
        ],
      };
      return [...earlier, primary];
    })
  );
  const seen = new Map<string, string>();
  planned.forEach((entry) => {
    if (!entry.attribution) return;
    const slot = `${entry.scenario.rule.ruleId}:${entry.attribution}`;
    const clash = seen.get(slot);
    if (clash && ownerOf(clash) !== ownerOf(entry.key))
      throw new Error(`${entry.key} and ${clash} share attribution value ${entry.attribution}`);
    seen.set(slot, entry.key);
  });
  return planned;
};

export const flattenDoc = (value: unknown, prefix = '', out: Fields = {}): Fields => {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) {
      flattenDoc(child, prefix ? `${prefix}.${key}` : key, out);
    }
  } else {
    out[prefix] = value;
  }
  return out;
};

const EXCLUDED_KEYS: RegExp[] = [
  /^labels\./,
  /^event\.(ingested|agent_id_status)$/,
  /^kibana\.alert\.original_event\.(ingested|agent_id_status)$/,
  /^kibana\.alert\.rule\.(from|to|interval|enabled|immutable|actions|exceptions_list|created_by|updated_by|indices|timestamp_override)$/,
  /^kibana\.version$/,
  /^kibana\.alert\.uuid$/,
  /^kibana\.alert\.group\.id$/,
  /^kibana\.alert\.start$/,
  /^kibana\.alert\.last_detected$/,
  /^kibana\.alert\.ancestors/,
  /^kibana\.alert\.rule\.execution\./,
  /^kibana\.alert\.rule\.(created_at|updated_at|revision)$/,
  /^kibana\.alert\.rule\.parameters\./,
  /^kibana\.alert\.rule\.uuid$/,
  /^kibana\.alert\.workflow_/,
  /^kibana\.alert\.status$/,
  /^kibana\.alert\.url$/,
  /^kibana\.alert\.threshold_result\.from$/,
  /^kibana\.alert\.intended_timestamp$/,
  /^kibana\.alert\.rule\.consumer$/,
  /^kibana\.alert\.rule\.producer$/,
  /^kibana\.alert\.rule\.category$/,
  /^kibana\.alert\.rule\.rule_type_id$/,
  /^kibana\.alert\.rule\.tags$/,
  /^kibana\.space_ids$/,
  /^event\.original$/,
  /^kibana\.alert\.rule\.(description|threat)(\.|$)/,
  /^kibana\.alert\.rule\.(note|false_positives|references|author|license|max_signals|risk_score_mapping|severity_mapping)$/,
];

const ENRICHMENT_PREFIX = /^network_enrichment\./;
const ALERT_CONTEXT_PREFIX = 'kibana.alert.context.';

export const alertKeyOf = (key: string): string =>
  key.replace(ENRICHMENT_PREFIX, ALERT_CONTEXT_PREFIX);

export const normalizeAlert = (
  source: Record<string, unknown>,
  ruleUuid: string,
  timestamp: string
): Fields => {
  const flat = flattenDoc(source);
  const kept: Fields = {};
  for (const [key, value] of Object.entries(flat)) {
    if (!EXCLUDED_KEYS.some((pattern) => pattern.test(key)) && value !== undefined) {
      kept[alertKeyOf(key)] = value;
    }
  }
  const isSequenceShell =
    'kibana.alert.group.id' in flat && !('kibana.alert.building_block_type' in flat);
  if ('kibana.alert.threshold_result.count' in kept || isSequenceShell) {
    delete kept['kibana.alert.original_time'];
  }
  kept['@timestamp'] = timestamp;
  kept['kibana.alert.rule.uuid'] = ruleUuid;
  return Object.fromEntries(Object.entries(kept).sort(([a], [b]) => a.localeCompare(b)));
};

const asArray = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

interface ThreatEntry {
  tactic?: { name?: string };
  technique?: Array<{ name?: string }>;
}

export const mitreOf = (source: Record<string, unknown>): MitreEntry[] =>
  asArray<ThreatEntry>(flattenDoc(source)['kibana.alert.rule.threat']).flatMap((threat) =>
    (threat.technique ?? []).map((technique) => ({
      tactic: threat.tactic?.name ?? '',
      technique: technique.name ?? '',
    }))
  );

const stringOf = (value: unknown): string => (typeof value === 'string' ? value : '');

export const ruleContextOf = (
  source: Record<string, unknown>,
  scenario: Pick<PackScenario, 'rule'>
): RuleContext => {
  const flat = flattenDoc(source);
  const parameters = (source['kibana.alert.rule.parameters'] ?? {}) as Record<string, unknown>;
  const falsePositives = asArray<string>(flat['kibana.alert.rule.false_positives']);
  const guide = stringOf(flat['kibana.alert.rule.note']);
  return {
    source: scenario.rule.source ?? 'prebuilt_unmodified',
    uuid: scenario.rule.ruleId,
    name: stringOf(flat['kibana.alert.rule.name']),
    description: stringOf(flat['kibana.alert.rule.description']),
    ruleId: scenario.rule.ruleId,
    ...(scenario.rule.aggregation ? { aggregation: true } : {}),
    version: Number(
      parameters.version ?? flat['kibana.alert.rule.parameters.version'] ?? scenario.rule.version
    ),
    type: scenario.rule.type,
    language: stringOf(parameters.language),
    query: stringOf(parameters.query),
    mitre: mitreOf(source),
    ...(falsePositives.length ? { falsePositives } : {}),
    ...(guide ? { investigationGuide: guide } : {}),
  };
};

export interface RecordSpec {
  id: string;
  rule: PackScenario['rule'];
  truth: CorpusRecord['truth'];
  provenance: CorpusRecord['provenance'];
  variantKind: CorpusRecord['variant']['kind'];
  baseScenarioId?: string;
  twinClass?: CorpusRecord['variant']['twinClass'];
  derivedFromContext?: boolean;
  changedIndicators: string[];
}

export const buildRecord = (
  spec: RecordSpec,
  origin: string,
  timestamp: string,
  alertSource: Record<string, unknown>,
  seed: string,
  enrichment: Fields = {}
): CorpusRecord => {
  const planned = Object.fromEntries(
    Object.entries(enrichment).map(([field, value]) => [alertKeyOf(field), value])
  );
  const alert = { ...planned, ...normalizeAlert(alertSource, spec.rule.ruleId, timestamp) };
  return {
    id: hashOf(alert),
    scenarioId: spec.id,
    truth: spec.truth,
    provenance: spec.provenance,
    split: assignSplit(spec.rule.ruleId, seed),
    kind: spec.rule.kind,
    rule: ruleContextOf(alertSource, spec),
    alert,
    variant: {
      kind: spec.variantKind,
      ...(spec.baseScenarioId ? { baseScenarioId: spec.baseScenarioId } : {}),
      changedIndicators: spec.changedIndicators,
      ...(spec.twinClass ? { twinClass: spec.twinClass } : {}),
    },
    derivedFromContext: spec.derivedFromContext ?? false,
    contextTruncated: false,
    provisional: true,
    origin,
  };
};

export const toRecord = (
  planned: PlannedRecord,
  alertSource: Record<string, unknown>,
  seed: string
): CorpusRecord => {
  const { scenario } = planned;
  const record = buildRecord(
    scenario,
    `cloud_pack:${planned.key}`,
    planned.timestamp,
    alertSource,
    seed,
    planned.enrichment
  );
  return planned.occurrence ? { ...record, occurrence: planned.occurrence } : record;
};
