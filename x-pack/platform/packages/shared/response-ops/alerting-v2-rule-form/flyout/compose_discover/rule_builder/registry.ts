/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { RuleBuilderCreateOption, RuleBuilderDefinition } from './types';
import type { ThresholdFormValues } from './threshold/form_types';
import {
  areAllStatsValid,
  DEFAULT_THRESHOLD_FORM_VALUES,
  generateId,
  getAvailableMetricLabels,
  getSeverityValidationError,
  hasReservedSeverityLabel,
  isMultiSeveritySupported,
  isSeveritySupported,
  reconcileAlertConditionMetrics,
} from './threshold/form_types';
import { getInvalidExpressionReferences } from './threshold/validate_metric_references';
import { RuleBuilderAlertConditionStep } from './threshold/alert_condition_step';
import { BuilderRecoveryForm } from './threshold/recovery_condition_step';
import { parseDiscoverQueryForBuilder, parseThresholdEsql } from './threshold/parse_esql';
import {
  THRESHOLD_CREATE_FLYOUT_TITLE,
  THRESHOLD_RULE_DESCRIPTION,
  THRESHOLD_RULE_TITLE,
  THRESHOLD_STEP_TITLE,
} from './threshold/translations';

const defineBuilder = <TState>(def: RuleBuilderDefinition<TState>): RuleBuilderDefinition =>
  def as RuleBuilderDefinition;

const areAllEvaluationReferencesValid = (values: ThresholdFormValues): boolean => {
  const availableLabels = getAvailableMetricLabels(values.stats, values.evaluations);
  return values.evaluations.every(
    (e) => getInvalidExpressionReferences(e.expression, availableLabels).length === 0
  );
};

const isSeverityConfigValid = (values: ThresholdFormValues): boolean => {
  // Severity must be representable by ES|QL generation, which only emits it for a single,
  // non-reserved-label condition. Reject unsupported states explicitly.
  if (!values.severity) return true;

  if (!isSeveritySupported(values.alertConditions)) return false;
  if (hasReservedSeverityLabel(values.stats, values.evaluations, values.groupByFields)) {
    return false;
  }
  const [firstCondition] = values.alertConditions;
  if (values.severity.mode === 'multi' && !isMultiSeveritySupported(firstCondition.comparator)) {
    return false;
  }
  if (getSeverityValidationError(values.severity, firstCondition) !== null) return false;

  return true;
};

const isThresholdFormValid = (values: ThresholdFormValues): boolean => {
  if (!values.indexPattern.trim()) return false;

  if (!areAllStatsValid(values.stats)) return false;

  if (!areAllEvaluationReferencesValid(values)) return false;

  const hasValidCondition = values.alertConditions.some(
    (c) => c.metric.trim() && c.threshold.length > 0
  );
  if (!hasValidCondition) return false;

  if (!isSeverityConfigValid(values)) return false;

  if (values.recovery) {
    const hasValidRecovery = values.recovery.conditions.some(
      (c) => c.metric.trim() && c.threshold.length > 0
    );
    if (!hasValidRecovery) return false;
  }

  return true;
};

const getValidatedThresholdValues = (values: ThresholdFormValues): ThresholdFormValues => ({
  ...values,
  alertConditions: reconcileAlertConditionMetrics(
    values.alertConditions,
    values.stats,
    values.evaluations
  ),
});

const thresholdDefinition = defineBuilder<ThresholdFormValues>({
  type: 'threshold',
  stepTitle: THRESHOLD_STEP_TITLE,
  createOption: {
    title: THRESHOLD_RULE_TITLE,
    description: THRESHOLD_RULE_DESCRIPTION,
    iconType: 'chartThreshold',
    order: 10,
    flyoutTitle: THRESHOLD_CREATE_FLYOUT_TITLE,
    dataTestSubj: 'createThresholdRuleCard',
  },
  createDefaultState: () => ({
    ...DEFAULT_THRESHOLD_FORM_VALUES,
    stats: DEFAULT_THRESHOLD_FORM_VALUES.stats.map((s) => ({ ...s, id: generateId() })),
    evaluations: [],
    alertConditions: DEFAULT_THRESHOLD_FORM_VALUES.alertConditions.map((c) => ({
      ...c,
      id: generateId(),
    })),
    groupByFields: [],
  }),
  renderStep: (props) => React.createElement(RuleBuilderAlertConditionStep, props),
  renderRecoveryStep: (props) => React.createElement(BuilderRecoveryForm, props),
  validate: (_state, builderState) =>
    // No builder state means the step cannot be valid yet (unlike ES|QL mode, which can proceed
    // on queryCommitted alone before builder state is initialized).
    builderState ? isThresholdFormValid(getValidatedThresholdValues(builderState)) : false,
  parseState: ({ query, recoveryQuery, timeField }) => {
    const values = parseThresholdEsql(query, recoveryQuery);
    if (!values) {
      return null;
    }
    return timeField ? { ...values, timeField } : values;
  },
  seedFromQuery: parseDiscoverQueryForBuilder,
  clearRecovery: ({ recovery: _, ...rest }) => rest,
});

export const thresholdRuleBuilder: RuleBuilderDefinition = thresholdDefinition;

export interface RuleBuilderCreateCard extends RuleBuilderCreateOption {
  type: string;
}

export interface RuleBuilderRegistryContract {
  register(definition: RuleBuilderDefinition): void;
  has(type: string): boolean;
  get(type: string): RuleBuilderDefinition | undefined;
  getCreateOptions(): RuleBuilderCreateCard[];
}

export class RuleBuilderRegistry implements RuleBuilderRegistryContract {
  private readonly definitions = new Map<string, RuleBuilderDefinition>();

  constructor() {
    this.register(thresholdDefinition);
  }

  public register(definition: RuleBuilderDefinition): void {
    const type = definition.type.trim();
    if (!type) {
      throw new Error('Rule builder type must be a non-empty string');
    }
    if (this.definitions.has(type)) {
      throw new Error(`Rule builder "${type}" is already registered`);
    }
    this.definitions.set(type, type === definition.type ? definition : { ...definition, type });
  }

  public has(type: string): boolean {
    return this.definitions.has(type.trim());
  }

  public get(type: string): RuleBuilderDefinition | undefined {
    return this.definitions.get(type.trim());
  }

  public getCreateOptions(): RuleBuilderCreateCard[] {
    return [...this.definitions.values()]
      .flatMap((definition) =>
        definition.createOption ? [{ type: definition.type, ...definition.createOption }] : []
      )
      .sort((a, b) => a.order - b.order || a.type.localeCompare(b.type));
  }
}
