/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import type { NightshiftSource } from '@kbn/nightshift-shared';
import type { Feature, MetricDefinition } from '@kbn/significant-events-schema';
import { detectionSignalReadingSchema } from '../../../../common/detection_signal';
import type { RuleRow } from '../../rules/managed_rule_reader';
import { computeRuleId } from '../../rules/rule_identity';
import type { GeneratorContext } from '../types';
import { compileRules } from './compile_rules';
import { SYMPTOM_METRICS_STRATEGY_ID } from './constants';
import { SymptomMetricsGenerator } from './symptom_metrics_generator';
import { SymptomMetricsStrategy } from './symptom_metrics_strategy';

const MINUTE = 60_000;
const T0 = Date.parse('2026-04-20T12:00:00Z');
const SERVICE = 'resource.attributes.service.name';
const source = {
  id: 'src',
  title: 'ORCA',
  esql: 'FROM metrics-a',
  enabled: true,
} as NightshiftSource;

const base: Omit<MetricDefinition, 'catalog_signal' | 'signal' | 'symptom_class'> = {
  schema_version: 1,
  origin: 'catalog',
  catalog_version: '2026.12.0',
  direction: 'higher_is_worse',
  entity: { type: 'service', name_field: SERVICE },
  native_entity: null,
  details_fields: [],
  data_stream: null,
  field: 'metrics.calls_total',
  mapping_type: 'double',
  metric_type: 'counter',
  counter_kind: 'cumulative',
  counter_kind_basis: 'mapping',
  temporality: null,
  unit: 'count_per_s',
  unit_source: 'catalog',
  unit_class: 'count',
  scale: 1,
  bounded: false,
  read: { query_mode: 'TS', recipe: 'rate' },
  series_split: [],
  series_key: [],
  combine_series: 'sum',
  zero_fill: false,
  ratio_of: null,
  ratio_denominator_field: null,
  filters: null,
  agent: null,
  checks: { preview: 'pass' },
  preview_record: null,
  produced_by: { code_version: 'test', at: '2026-12-03T00:00:00Z' },
};

const calls: MetricDefinition = {
  ...base,
  catalog_signal: 'span.call_rate',
  signal: 'span.call_rate',
  symptom_class: 'traffic',
  direction: 'both',
};
const errors: MetricDefinition = {
  ...base,
  catalog_signal: 'span.error_ratio',
  signal: 'span.error_ratio',
  symptom_class: 'errors',
  zero_fill: true,
  ratio_of: 'md_calls_def',
  filters: { field: 'attributes.status_code', eq: 'STATUS_CODE_ERROR' },
};

const feature = (id: string, definition: MetricDefinition): Feature => ({
  id,
  uuid: id,
  source_id: source.id,
  type: 'metric_definition',
  description: definition.signal,
  confidence: 90,
  properties: definition as unknown as Record<string, unknown>,
});

const features = [feature('md_calls_def', calls), feature('md_errors_def', errors)];
const knowledge = { listFeatures: async () => features, listQueries: async () => [] };

const context = (rows: RuleRow[], enabled = true): GeneratorContext => {
  const { rules } = compileRules({
    source,
    definitions: [
      { id: 'md_calls_def', definition: calls },
      { id: 'md_errors_def', definition: errors },
    ],
    cpsEnabled: false,
  });
  const ruleId = computeRuleId({
    spaceId: 'default',
    strategy: SYMPTOM_METRICS_STRATEGY_ID,
    sourceId: source.id,
    data: rules[0].data,
  });
  return {
    spaceId: 'default',
    sources: [source],
    window: { from: T0 + 65 * MINUTE, to: T0 + 70 * MINUTE },
    esClient: {} as GeneratorContext['esClient'],
    history: { readHistory: async () => new Map() },
    knowledge,
    rules: {
      listManaged: async () => [
        { id: ruleId, name: 'r', enabled, created_at: new Date(T0).toISOString(), tags: [] },
      ],
      readRows: async () => rows.map((row) => ({ ...row, rule_id: ruleId })),
    },
    cpsEnabled: false,
    abortSignal: new AbortController().signal,
    logger: loggerMock.create(),
  } as unknown as GeneratorContext;
};

/** One rule run per minute, each writing the last 6 minutes for two services. */
const rows = (errorsPerMinute: (minute: number) => number): RuleRow[] => {
  const out: RuleRow[] = [];
  for (let run = 6; run <= 73; run++) {
    const at = T0 + run * MINUTE;
    for (let back = 6; back >= 1; back--) {
      const minute = at - back * MINUTE;
      for (const entity of ['checkout', 'cart']) {
        const errorsNow = entity === 'checkout' ? errorsPerMinute(minute) : 10;
        out.push({
          rule_id: '',
          scheduled_timestamp: at,
          data: {
            minute: new Date(minute).toISOString(),
            entity,
            c0: 1000 / 60,
            c1: errorsNow / 60,
          },
        } as RuleRow);
      }
    }
  }
  return out;
};

describe('SymptomMetricsGenerator', () => {
  it('reads stored definitions, judges the rule rows and writes valid readings', async () => {
    const burstFrom = T0 + 65 * MINUTE;
    const result = await new SymptomMetricsGenerator().generate(
      context(rows((minute) => (minute >= burstFrom ? 200 : 10)))
    );
    expect(result.notes).toEqual([]);
    for (const reading of result.readings) {
      expect(detectionSignalReadingSchema.safeParse(reading).success).toBe(true);
      expect(reading.evidence_esql).not.toMatch(/NOW\(\)/);
    }
    const checkoutErrors = result.readings
      .filter(
        ({ entity, details }) => entity.name === 'checkout' && details.check === 'error_ratio'
      )
      .map(({ status }) => status);
    expect(checkoutErrors).toEqual(['recovered', 'breached', 'breached', 'breached', 'breached']);
    const cartErrors = result.readings.filter(
      ({ entity, details }) => entity.name === 'cart' && details.check === 'error_ratio'
    );
    expect(cartErrors.every(({ status }) => status === 'recovered')).toBe(true);
    expect(result.readings.every(({ role }) => role === 'supporting')).toBe(true);
    expect(result.readings.find(({ details }) => details.check === 'error_ratio')).toMatchObject({
      unit: 'ratio',
      compare_with_normal: false,
    });
  });

  it('notes a rule that is not enabled and writes nothing for it', async () => {
    const result = await new SymptomMetricsGenerator().generate(
      context(
        rows(() => 10),
        false
      )
    );
    expect(result.readings).toEqual([]);
    expect(result.notes[0]).toMatch(/not enabled/);
  });
});

describe('SymptomMetricsStrategy.resources', () => {
  it('asks for one rule for the source, on while the source is enabled', async () => {
    const { resources, notes } = await new SymptomMetricsStrategy().resources({
      spaceId: 'default',
      sources: [source],
      knowledge,
      cpsEnabled: false,
    } as never);
    expect(notes).toEqual([]);
    expect(resources).toHaveLength(1);
    expect(resources[0]).toMatchObject({
      kind: 'alerting_rule',
      source_id: 'src',
      enabled: true,
      data: { schedule: { every: '1m' } },
    });
  });
});
