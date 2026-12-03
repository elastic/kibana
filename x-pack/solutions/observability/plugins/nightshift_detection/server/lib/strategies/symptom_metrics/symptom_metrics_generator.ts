/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { NightshiftSource } from '@kbn/nightshift-shared';
import type { MetricDefinition } from '@kbn/significant-events-schema';
import {
  METRIC_DEFINITION_FEATURE_TYPE,
  parseMetricDefinition,
} from '@kbn/significant-events-schema';
import { MAX_ROWS, type RuleRow } from '../../rules/managed_rule_reader';
import { computeRuleId } from '../../rules/rule_identity';
import type {
  DetectionSignalGenerator,
  DetectionSignalReading,
  GenerateResult,
  GeneratorContext,
} from '../types';
import type { CompiledRule, StoredDefinition } from './compile_rules';
import { buildEvidenceQuery, compileRules, ENTITY_COLUMN, MINUTE_COLUMN } from './compile_rules';
import { SYMPTOM_METRICS_SETTINGS as S, SYMPTOM_METRICS_STRATEGY_ID } from './constants';
import type { Judgement, Point } from './judge';
import { checkFor, findSourceSilence, judgeSeries } from './judge';

const MINUTE = 60_000;

/** Minutes a rule run must be past a minute's end before its value for that minute counts as settled. */
const SETTLED_AFTER_MINUTES = 2;

export interface SourceDefinitions {
  source: NightshiftSource;
  definitions: StoredDefinition[];
  invalid: Array<{ id: string; reason: string }>;
}

/** Reads and parses a source's stored metric definitions through the knowledge contract only. */
export const readDefinitions = async (
  knowledge: GeneratorContext['knowledge'],
  sources: NightshiftSource[]
): Promise<SourceDefinitions[]> => {
  const features = await knowledge.listFeatures({
    sourceIds: sources.map(({ id }) => id),
    types: [METRIC_DEFINITION_FEATURE_TYPE],
  });
  return sources.map((source) => {
    const parsed = features
      .filter(({ source_id: sourceId }) => sourceId === source.id)
      .map(parseMetricDefinition);
    return {
      source,
      definitions: parsed.flatMap((item) =>
        item.ok ? [{ id: item.id, definition: item.definition }] : []
      ),
      invalid: parsed.flatMap((item) => (item.ok ? [] : [{ id: item.id, reason: item.reason }])),
    };
  });
};

const cell = (value: unknown): string | null =>
  value === null || value === undefined ? null : String(value);

interface SeriesValues {
  definitionId: string;
  entity: string | null;
  seriesKey: Record<string, string | null>;
  points: Map<number, number | null>;
}

const seriesId = (
  definitionId: string,
  entity: string | null,
  key: Record<string, string | null>
): string => JSON.stringify([definitionId, entity, key]);

/**
 * Turns one rule's rows into per-series points. Runs overlap, so each minute takes the newest run that
 * ran at least two minutes after it; every minute some run covered is present, null when no row.
 */
const toSeries = (
  rule: CompiledRule,
  rows: RuleRow[],
  lookbackMinutes: number
): Map<string, SeriesValues> => {
  const covered = new Set<number>();
  const best = new Map<string, { at: number; row: Record<string, unknown> }>();
  for (const { scheduled_timestamp: at, data } of rows) {
    const end = Math.floor(at / MINUTE) * MINUTE;
    for (
      let minute = end - lookbackMinutes * MINUTE;
      minute < end - SETTLED_AFTER_MINUTES * MINUTE + MINUTE;
      minute += MINUTE
    ) {
      covered.add(minute);
    }
    const minute = Date.parse(String(data[MINUTE_COLUMN]));
    if (!Number.isFinite(minute) || minute > at - SETTLED_AFTER_MINUTES * MINUTE) continue;
    const key = JSON.stringify([
      minute,
      data[ENTITY_COLUMN] ?? null,
      rule.seriesKey.map((field) => data[field] ?? null),
    ]);
    const prior = best.get(key);
    if (!prior || prior.at < at) best.set(key, { at, row: data });
  }
  const series = new Map<string, SeriesValues>();
  const ensure = (
    definitionId: string,
    entity: string | null,
    seriesKey: Record<string, string | null>
  ) => {
    const id = seriesId(definitionId, entity, seriesKey);
    let found = series.get(id);
    if (!found) {
      found = { definitionId, entity, seriesKey, points: new Map() };
      series.set(id, found);
    }
    return found;
  };
  for (const { row } of best.values()) {
    const minute = Date.parse(String(row[MINUTE_COLUMN]));
    const entity = cell(row[ENTITY_COLUMN]);
    const seriesKey = Object.fromEntries(rule.seriesKey.map((field) => [field, cell(row[field])]));
    for (const [column, definitionId] of Object.entries(rule.columns)) {
      const value = row[column];
      ensure(definitionId, entity, seriesKey).points.set(
        minute,
        typeof value === 'number' && Number.isFinite(value) ? value : null
      );
    }
  }
  // Every covered minute without a row for a series is present as null (the rule ran, no value).
  for (const values of series.values()) {
    for (const minute of covered) if (!values.points.has(minute)) values.points.set(minute, null);
  }
  return series;
};

const toPoints = (values: Map<number, number | null> | undefined): Point[] =>
  [...(values ?? new Map<number, number | null>())]
    .sort(([a], [b]) => a - b)
    .map(([minute, value]) => ({ minute, value }));

/**
 * The request series a latency definition is judged with: a traffic definition on the same entity and
 * series key and filter, preferring the same field (a histogram's own count).
 */
const findLatencyPair = (
  definition: MetricDefinition,
  all: StoredDefinition[]
): StoredDefinition | undefined => {
  const sameKey = (other: MetricDefinition) =>
    other.symptom_class === 'traffic' &&
    JSON.stringify(other.filters) === JSON.stringify(definition.filters) &&
    other.entity.name_field === definition.entity.name_field &&
    JSON.stringify([...other.series_key].sort()) ===
      JSON.stringify([...definition.series_key].sort());
  const candidates = all.filter(({ definition: other }) => sameKey(other));
  return (
    candidates.find(({ definition: other }) => other.field === definition.field) ?? candidates[0]
  );
};

const IMPORTANCE: Readonly<Record<string, number>> = {
  error_ratio: 70,
  latency: 60,
  silence: 60,
  band: 40,
};

const readingUnit = (definition: MetricDefinition, judgement: Judgement): string => {
  if (judgement.check === 'error_ratio') return 'ratio';
  if (judgement.check === 'silence') return 'count';
  return definition.unit;
};

/** Generator of the symptom_metrics prototype: reads its rules' rows and judges each series. */
export class SymptomMetricsGenerator implements DetectionSignalGenerator {
  public async generate(context: GeneratorContext): Promise<GenerateResult> {
    const { spaceId, window, rules, cpsEnabled, abortSignal } = context;
    const notes: string[] = [];
    const bySource = await readDefinitions(context.knowledge, context.sources);
    const managed = await rules.listManaged({ strategy: SYMPTOM_METRICS_STRATEGY_ID });
    const enabledRuleIds = new Set(managed.filter(({ enabled }) => enabled).map(({ id }) => id));

    const planned: Array<{
      source: NightshiftSource;
      rule: CompiledRule;
      ruleId: string;
      all: StoredDefinition[];
    }> = [];
    for (const { source, definitions, invalid } of bySource) {
      if (invalid.length > 0)
        notes.push(
          `source [${source.id}] has ${invalid.length} metric definitions that do not parse`
        );
      const { rules: compiled } = compileRules({ source, definitions, cpsEnabled });
      for (const rule of compiled) {
        const ruleId = computeRuleId({
          spaceId,
          strategy: SYMPTOM_METRICS_STRATEGY_ID,
          sourceId: source.id,
          data: rule.data,
        });
        if (!enabledRuleIds.has(ruleId)) {
          notes.push(
            `source [${source.id}] has a metric symptoms rule that is not enabled, so its definitions are not watched`
          );
          continue;
        }
        planned.push({ source, rule, ruleId, all: definitions });
      }
    }
    if (planned.length === 0) return { readings: [], notes, truncated: false };

    const history = (S.normal_minutes + S.hold_minutes + S.error_pool_minutes) * MINUTE;
    const rows = await rules.readRows({
      spaceId,
      ruleIds: planned.map(({ ruleId }) => ruleId),
      from: window.from - history,
      to: window.to + SETTLED_AFTER_MINUTES * MINUTE,
      abortSignal,
    });
    const lookbackMinutes = S.rule_window_minutes + 2;

    const readings: DetectionSignalReading[] = [];
    for (const { source, all } of uniqueSources(planned)) {
      const sourceRules = planned.filter((item) => item.source.id === source.id);
      const seriesById = new Map<string, SeriesValues>();
      for (const { rule, ruleId } of sourceRules) {
        const ruleRows = rows.filter(({ rule_id: id }) => id === ruleId);
        if (ruleRows.length === 0)
          notes.push(`a metric symptoms rule of source [${source.id}] wrote no row in the window`);
        for (const [id, values] of toSeries(rule, ruleRows, lookbackMinutes))
          seriesById.set(id, values);
      }
      const definitionsById = new Map(all.map((item) => [item.id, item.definition]));
      const silences: Array<{
        entity: string;
        judgements: Judgement[];
        reading: DetectionSignalReading[];
      }> = [];

      for (const values of seriesById.values()) {
        const definition = definitionsById.get(values.definitionId);
        if (!definition) continue;
        const pairId =
          definition.ratio_of ??
          (definition.symptom_class === 'latency'
            ? findLatencyPair(definition, all)?.id
            : undefined);
        const pair = pairId
          ? seriesById.get(seriesId(pairId, values.entity, values.seriesKey))
          : undefined;
        const judgements = judgeSeries({
          definition,
          points: toPoints(values.points),
          pair: pair ? toPoints(pair.points) : undefined,
          window,
        });
        const seriesReadings = judgements.map((judgement) =>
          this.toReading({
            source,
            definitionId: values.definitionId,
            definition,
            values,
            judgement,
            cpsEnabled,
          })
        );
        readings.push(...seriesReadings);
        if (checkFor(definition, Boolean(pair)) === 'silence' && values.entity) {
          silences.push({ entity: values.entity, judgements, reading: seriesReadings });
        }
      }

      // Source silence (#2101): one source reading per minute; the services' own silences become supporting.
      const silentMinutes = findSourceSilence(silences);
      for (const minute of silentMinutes) {
        readings.push({
          fingerprint: `source_silence|${source.id}`,
          source_id: source.id,
          entity: { type: 'source', name: source.id },
          bucket_start: minute,
          bucket_end: minute + MINUTE,
          status: 'breached',
          unit: 'count',
          title: `Metrics source ${source.title} went silent`,
          description:
            'Half or more of the services this source measures stopped sending in the same minute.',
          importance: 70,
          evidence_esql:
            buildEvidenceQuery({
              definition:
                definitionsById.get(silences[0].reading[0]?.details.definition_id as string) ??
                all[0].definition,
              sourceEsql: source.esql,
              from: minute - 30 * MINUTE,
              to: minute + 5 * MINUTE,
              entity: null,
              seriesKey: {},
              cpsEnabled,
            }) ?? `FROM ${source.id}`,
          role: S.role.traffic,
          compare_with_normal: false,
          details: { check: 'source_silence', services: silences.length },
        });
        for (const { reading } of silences) {
          for (const item of reading) if (item.bucket_start === minute) item.role = 'supporting';
        }
      }
    }
    return { readings, notes, truncated: rows.length >= MAX_ROWS };
  }

  private toReading({
    source,
    definitionId,
    definition,
    values,
    judgement,
    cpsEnabled,
  }: {
    source: NightshiftSource;
    definitionId: string;
    definition: MetricDefinition;
    values: SeriesValues;
    judgement: Judgement;
    cpsEnabled: boolean;
  }): DetectionSignalReading {
    const sourceLevel = definition.entity.type === 'source' || values.entity === null;
    const entity = sourceLevel
      ? { type: 'source' as const, name: source.id }
      : { type: definition.entity.type, name: values.entity as string };
    const keyText = Object.values(values.seriesKey).filter(Boolean).join(' ');
    const subject = [values.entity, keyText].filter(Boolean).join(' ');
    const evidence = buildEvidenceQuery({
      definition,
      sourceEsql: source.esql,
      from: judgement.minute - 30 * MINUTE,
      to: judgement.minute + 5 * MINUTE,
      entity: values.entity,
      seriesKey: values.seriesKey,
      cpsEnabled,
    });
    return {
      fingerprint: seriesId(definitionId, values.entity, values.seriesKey),
      source_id: source.id,
      entity,
      bucket_start: judgement.minute,
      bucket_end: judgement.minute + MINUTE,
      status: judgement.status,
      ...(judgement.status === 'no_data' || judgement.value === undefined
        ? {}
        : { value: judgement.value }),
      unit: readingUnit(definition, judgement),
      title: `${definition.signal} ${subject}`.trim().slice(0, 500),
      description: `${definition.signal} from ${definition.field}${subject ? ` for ${subject}` : ''}, judged by the ${judgement.check.replace('_', ' ')} check.`,
      importance: IMPORTANCE[judgement.check],
      evidence_esql: evidence ?? `FROM ${source.id}`,
      role: S.role[definition.symptom_class],
      compare_with_normal: judgement.check === 'latency',
      details: {
        ...judgement.details,
        check: judgement.check,
        definition_id: definitionId,
        signal: definition.signal,
        field: definition.field,
        direction: definition.direction,
        symptom_class: definition.symptom_class,
        series_key: keyText || null,
        ...(definition.native_entity
          ? { native_entity_field: definition.native_entity.name_field }
          : {}),
      },
    };
  }
}

const uniqueSources = <T extends { source: NightshiftSource; all: StoredDefinition[] }>(
  items: T[]
): T[] => {
  const seen = new Set<string>();
  return items.filter(({ source }) => (seen.has(source.id) ? false : (seen.add(source.id), true)));
};
