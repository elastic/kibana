/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { injectable } from 'inversify';
import type { DetectionStrategy } from '../detection_strategy';
import type { DesiredResources, DetectionStrategyDescriptor, ResourceContext } from '../types';
import { compileRules } from './compile_rules';
import { SYMPTOM_METRICS_SETTINGS, SYMPTOM_METRICS_STRATEGY_ID } from './constants';
import { readDefinitions, SymptomMetricsGenerator } from './symptom_metrics_generator';

/**
 * Symptom metrics (prototype, elastic/nightshift-program#2112): stored `metric_definition` knowledge
 * describes what a metrics source measures, and the strategy reports error ratio, latency, silence
 * and saturation symptoms on it. Prototype for the Detection team to adopt or rewrite.
 */
@injectable()
export class SymptomMetricsStrategy implements DetectionStrategy {
  public readonly descriptor: DetectionStrategyDescriptor = {
    id: SYMPTOM_METRICS_STRATEGY_ID,
    version: 1,
    name: 'Symptom metrics (prototype)',
    description:
      'Reports when a service measured by a metrics source fails, slows down, goes silent or saturates against its own normal.',
    cadence_minutes: SYMPTOM_METRICS_SETTINGS.rule_every_minutes,
    settle_minutes: 2,
    daily_new_event_cap: 10,
  };

  public readonly generator = new SymptomMetricsGenerator();

  /** The fewest rules per source that read its stored definitions; on while the source is enabled. */
  public async resources({
    sources,
    knowledge,
    cpsEnabled,
  }: ResourceContext): Promise<DesiredResources> {
    const result: Required<DesiredResources> = { resources: [], skipped: [], notes: [] };
    for (const { source, definitions, invalid } of await readDefinitions(knowledge, sources)) {
      for (const { id, reason } of invalid)
        result.notes.push(`${source.id}: metric definition [${id}] does not parse: ${reason}`);
      if (definitions.length === 0) continue;
      const { rules, skipped } = compileRules({ source, definitions, cpsEnabled });
      for (const { id, reason } of skipped)
        result.notes.push(`${source.id}: metric definition [${id}] ${reason}`);
      for (const rule of rules) {
        result.resources.push({
          kind: 'alerting_rule',
          source_id: source.id,
          enabled: source.enabled,
          data: rule.data,
        });
      }
    }
    return result;
  }
}
