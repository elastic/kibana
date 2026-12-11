/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { useFormContext } from 'react-hook-form';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import {
  EuiButtonEmpty,
  EuiButtonGroup,
  EuiButtonIcon,
  EuiCallOut,
  EuiComboBox,
  EuiFieldNumber,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormErrorText,
  EuiFormRow,
  EuiHorizontalRule,
  EuiPanel,
  EuiSelect,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import { useDebouncedValue } from '@kbn/react-hooks';
import { getDatasets } from '@kbn/esql-utils';
import { recoveryStrategy } from '@kbn/alerting-v2-schemas';
import type { FormValues } from '../../../../form/types';
import { useResolveTimeField } from '../../use_resolve_time_field';
import { useDataFields } from '../../../../form/hooks/use_data_fields';
import { useIndexSources } from '../../../../form/hooks/use_index_sources';
import type { RuleBuilderStepProps } from '../types';
import type {
  ThresholdFormValues,
  StatDefinition,
  EvaluationDefinition,
  AlertCondition,
  Aggregation,
  Comparator,
} from './form_types';
import {
  AGGREGATIONS_REQUIRING_FIELD,
  DEFAULT_STAT,
  DEFAULT_ALERT_CONDITION,
  deriveStatLabel,
  nextEvalLabel,
  nextStatLabel,
  reconcileAlertConditionMetrics,
  syncConditionsForLabelChange,
  clearConditionsForRemovedMetric,
  isStatLabelValid,
  isStatFieldValid,
  generateId,
  getAvailableMetricLabels,
  reconcileSeverity,
  isSeveritySupported,
  hasReservedSeverityLabel,
  getReservedSeverityLabelSources,
} from './form_types';
import { buildThresholdEsql, buildRecoveryBlock } from './build_esql';
import { EvaluationExpressionField } from './evaluation_expression_field';
import { SeveritySection } from './severity_section';
import { splitQuery } from '../../use_heuristic_split';
import { OPTIONAL_LABEL } from '../../../../form/optional_field_label';
import {
  AGGREGATION_OPTIONS,
  COMPARATOR_OPTIONS,
  CONDITION_OPERATOR_OPTIONS,
  SEVERITY_RESERVED_LABEL_NOTICE,
  STAT_FIELD_REQUIRED_ERROR,
  STAT_LABEL_REQUIRED_ERROR,
} from './translations';
import { getInvalidExpressionReferences } from './validate_metric_references';

export const RuleBuilderAlertConditionStep: React.FC<RuleBuilderStepProps<ThresholdFormValues>> = ({
  state,
  dispatch,
  services,
  builderState: thresholdValues,
  setBuilderState: onThresholdValuesChange,
}) => {
  const thresholdValuesRef = useRef(thresholdValues);
  thresholdValuesRef.current = thresholdValues;
  const { setValue, watch } = useFormContext<FormValues>();
  const isAlert = watch('kind') === 'alert';

  const { data: indexOptions, isLoading: isLoadingIndices } = useIndexSources({
    http: services.http,
    application: services.application,
    getDatasets: () => getDatasets(services.http),
    projectRouting: services.cps?.cpsManager?.getDefaultProjectRouting(),
  });

  const fromQuery = thresholdValues.indexPattern ? `FROM ${thresholdValues.indexPattern}` : '';

  const {
    data: fieldMap,
    isError: isFieldMapError,
    isLoading: isLoadingFieldMap,
  } = useDataFields({
    query: fromQuery,
    http: services.http,
    dataViews: services.dataViews,
    search: services.data.search.search,
    projectRouting: services.cps?.cpsManager?.getDefaultProjectRouting(),
  });

  const numericFields = useMemo(
    () =>
      Object.values(fieldMap)
        .filter((f) =>
          [
            'integer',
            'long',
            'float',
            'double',
            'number',
            'half_float',
            'scaled_float',
            'histogram',
            'exponential_histogram',
            'tdigest',
            'aggregate_metric_double',
          ].includes(f.type)
        )
        .map((f) => f.name)
        .sort(),
    [fieldMap]
  );

  const allFields = useMemo(
    () =>
      Object.values(fieldMap)
        .map((f) => f.name)
        .sort(),
    [fieldMap]
  );

  const handleTimeFieldChange = useCallback(
    (field: string) => {
      // Auto-resolution after mount is not a user edit. Marking it dirty makes Back
      // and X confirm on a form the user has not touched.
      onThresholdValuesChange(
        { ...thresholdValuesRef.current, timeField: field },
        { origin: 'init' }
      );
    },
    [onThresholdValuesChange]
  );

  // Two-step time-field resolution: ES|QL column introspection first, then the
  // getESQLTimeFieldFromQuery API fallback when introspection yields no date columns.
  // This mirrors the compose/discover flow and correctly handles federated sources
  // whose temporal column might not appear in a standard field-caps response.
  const { timeFieldOptions } = useResolveTimeField({
    query: fromQuery,
    timeField: thresholdValues.timeField,
    onTimeFieldChange: handleTimeFieldChange,
    http: services.http,
    dataViews: services.dataViews,
    search: services.data.search.search,
    projectRouting: services.cps?.cpsManager?.getDefaultProjectRouting(),
  });

  const esqlQuery = useMemo(() => buildThresholdEsql(thresholdValues), [thresholdValues]);
  const recoveryBlock = useMemo(() => buildRecoveryBlock(thresholdValues), [thresholdValues]);

  // Rebuild and commit ES|QL whenever form values change. state.queryCommitted is read to
  // invalidate when the derived query becomes empty; commit only when not yet committed.
  useEffect(() => {
    if (!esqlQuery) {
      if (state.queryCommitted) {
        dispatch({ type: 'INVALIDATE_QUERY' });
      }
      return;
    }

    if (isAlert) {
      const { base, alertBlock } = splitQuery(esqlQuery);
      setValue('query', { base, breach: { segment: alertBlock } });
      if (recoveryBlock) {
        setValue('recovery', { strategy: recoveryStrategy.condition, segment: recoveryBlock });
      }
    } else {
      setValue('query', { base: esqlQuery, breach: { segment: '' } });
    }
    setValue('timeField', thresholdValues.timeField);
    if (thresholdValues.groupByFields.length > 0) {
      setValue('grouping', { fields: thresholdValues.groupByFields });
    } else {
      setValue('grouping', undefined);
    }

    if (!state.queryCommitted) {
      dispatch({ type: 'COMMIT_QUERY' });
    }
  }, [
    thresholdValues,
    esqlQuery,
    recoveryBlock,
    isAlert,
    setValue,
    dispatch,
    state.queryCommitted,
  ]);

  const update = useCallback(
    <K extends keyof ThresholdFormValues>(field: K, value: ThresholdFormValues[K]) => {
      onThresholdValuesChange({ ...thresholdValues, [field]: value });
    },
    [thresholdValues, onThresholdValuesChange]
  );

  const updateGroupByFields = useCallback(
    (groupByFields: string[]) => {
      // A group-by field named `severity` collides with the generated column, so clear severity.
      onThresholdValuesChange({
        ...thresholdValues,
        groupByFields,
        severity: reconcileSeverity(
          thresholdValues.severity,
          thresholdValues.alertConditions,
          hasReservedSeverityLabel(
            thresholdValues.stats,
            thresholdValues.evaluations,
            groupByFields
          )
        ),
      });
    },
    [thresholdValues, onThresholdValuesChange]
  );

  // ── Stat helpers ──
  const updateStat = useCallback(
    (index: number, updates: Partial<StatDefinition>) => {
      const oldLabel = thresholdValues.stats[index].label;
      const next = [...thresholdValues.stats];
      next[index] = { ...next[index], ...updates };
      // Auto-derive label when aggregation or field changes, but not when
      // the user is explicitly editing the label.
      if (('aggregation' in updates || 'field' in updates) && !('label' in updates)) {
        const s = next[index];
        next[index] = { ...s, label: deriveStatLabel(s.aggregation, s.field) };
      }
      const newLabel = next[index].label;
      const statLabels = thresholdValues.stats.map((s) => s.label);
      const updatedConditions = syncConditionsForLabelChange(
        thresholdValues.alertConditions,
        statLabels,
        index,
        oldLabel,
        newLabel,
        next,
        thresholdValues.evaluations
      );
      const updatedRecoveryConditions = thresholdValues.recovery
        ? syncConditionsForLabelChange(
            thresholdValues.recovery.conditions,
            statLabels,
            index,
            oldLabel,
            newLabel,
            next,
            thresholdValues.evaluations
          )
        : undefined;
      onThresholdValuesChange({
        ...thresholdValues,
        stats: next,
        alertConditions: updatedConditions,
        // Renaming a stat to `severity` collides with the generated column, so severity clears.
        severity: reconcileSeverity(
          thresholdValues.severity,
          updatedConditions,
          hasReservedSeverityLabel(next, thresholdValues.evaluations, thresholdValues.groupByFields)
        ),
        ...(thresholdValues.recovery && {
          recovery: { ...thresholdValues.recovery, conditions: updatedRecoveryConditions! },
        }),
      });
    },
    [thresholdValues, onThresholdValuesChange]
  );

  const addStat = useCallback(() => {
    const existingLabels = thresholdValues.stats.map((s) => s.label);
    const label = nextStatLabel(existingLabels, DEFAULT_STAT.aggregation);
    onThresholdValuesChange({
      ...thresholdValues,
      stats: [...thresholdValues.stats, { id: generateId(), ...DEFAULT_STAT, label }],
    });
  }, [thresholdValues, onThresholdValuesChange]);

  const removeStat = useCallback(
    (index: number) => {
      const removedLabel = thresholdValues.stats[index].label;
      const next = thresholdValues.stats.filter((_, i) => i !== index);
      const remainingStats = next.length ? next : [{ id: generateId(), ...DEFAULT_STAT }];
      const cleanedConditions = reconcileAlertConditionMetrics(
        clearConditionsForRemovedMetric(
          thresholdValues.alertConditions,
          removedLabel,
          remainingStats,
          thresholdValues.evaluations
        ),
        remainingStats,
        thresholdValues.evaluations
      );
      const cleanedRecoveryConditions = thresholdValues.recovery
        ? reconcileAlertConditionMetrics(
            clearConditionsForRemovedMetric(
              thresholdValues.recovery.conditions,
              removedLabel,
              remainingStats,
              thresholdValues.evaluations
            ),
            remainingStats,
            thresholdValues.evaluations
          )
        : undefined;
      onThresholdValuesChange({
        ...thresholdValues,
        stats: remainingStats,
        alertConditions: cleanedConditions,
        ...(thresholdValues.recovery && {
          recovery: { ...thresholdValues.recovery, conditions: cleanedRecoveryConditions! },
        }),
      });
    },
    [thresholdValues, onThresholdValuesChange]
  );

  // ── Evaluation helpers ──
  const addEvaluation = useCallback(() => {
    const existingLabels = thresholdValues.evaluations.map((e) => e.label);
    onThresholdValuesChange({
      ...thresholdValues,
      evaluations: [
        ...thresholdValues.evaluations,
        { id: generateId(), label: nextEvalLabel(existingLabels), expression: '' },
      ],
    });
  }, [thresholdValues, onThresholdValuesChange]);

  const updateEvaluation = useCallback(
    (index: number, updates: Partial<EvaluationDefinition>) => {
      const oldLabel = thresholdValues.evaluations[index].label;
      const next = [...thresholdValues.evaluations];
      next[index] = { ...next[index], ...updates };
      const newLabel = next[index].label;
      const evalLabels = thresholdValues.evaluations.map((e) => e.label);
      const updatedConditions = syncConditionsForLabelChange(
        thresholdValues.alertConditions,
        evalLabels,
        index,
        oldLabel,
        newLabel,
        thresholdValues.stats,
        next
      );
      const updatedRecoveryConditions = thresholdValues.recovery
        ? syncConditionsForLabelChange(
            thresholdValues.recovery.conditions,
            evalLabels,
            index,
            oldLabel,
            newLabel,
            thresholdValues.stats,
            next
          )
        : undefined;
      onThresholdValuesChange({
        ...thresholdValues,
        evaluations: next,
        alertConditions: updatedConditions,
        // Renaming an evaluation to `severity` collides with the generated column, so it clears.
        severity: reconcileSeverity(
          thresholdValues.severity,
          updatedConditions,
          hasReservedSeverityLabel(thresholdValues.stats, next, thresholdValues.groupByFields)
        ),
        ...(thresholdValues.recovery && {
          recovery: { ...thresholdValues.recovery, conditions: updatedRecoveryConditions! },
        }),
      });
    },
    [thresholdValues, onThresholdValuesChange]
  );

  const removeEvaluation = useCallback(
    (index: number) => {
      const removedLabel = thresholdValues.evaluations[index].label;
      const remainingEvaluations = thresholdValues.evaluations.filter((_, i) => i !== index);
      const cleanedConditions = reconcileAlertConditionMetrics(
        clearConditionsForRemovedMetric(
          thresholdValues.alertConditions,
          removedLabel,
          thresholdValues.stats,
          remainingEvaluations
        ),
        thresholdValues.stats,
        remainingEvaluations
      );
      const cleanedRecoveryConditions = thresholdValues.recovery
        ? reconcileAlertConditionMetrics(
            clearConditionsForRemovedMetric(
              thresholdValues.recovery.conditions,
              removedLabel,
              thresholdValues.stats,
              remainingEvaluations
            ),
            thresholdValues.stats,
            remainingEvaluations
          )
        : undefined;
      onThresholdValuesChange({
        ...thresholdValues,
        evaluations: remainingEvaluations,
        alertConditions: cleanedConditions,
        ...(thresholdValues.recovery && {
          recovery: { ...thresholdValues.recovery, conditions: cleanedRecoveryConditions! },
        }),
      });
    },
    [thresholdValues, onThresholdValuesChange]
  );

  // ── Alert condition helpers ──
  const metricOptions = useMemo(() => {
    return getAvailableMetricLabels(thresholdValues.stats, thresholdValues.evaluations);
  }, [thresholdValues.stats, thresholdValues.evaluations]);

  // Debounced so warnings don't flash on every keystroke while the user is still typing.
  const debouncedEvaluations = useDebouncedValue(thresholdValues.evaluations, 500);

  const evaluationInvalidRefs = useMemo(() => {
    const map = new Map<string, string[]>();
    debouncedEvaluations.forEach((evaluation) => {
      const invalidRefs = getInvalidExpressionReferences(evaluation.expression, metricOptions);
      if (invalidRefs.length > 0) {
        map.set(evaluation.id, invalidRefs);
      }
    });
    return map;
  }, [debouncedEvaluations, metricOptions]);

  const updateCondition = useCallback(
    (index: number, updates: Partial<AlertCondition>) => {
      const next = [...thresholdValues.alertConditions];
      next[index] = { ...next[index], ...updates };
      // Severity inherits the condition's comparator, so re-check it stays applicable. Its
      // thresholds are independent of the condition threshold (no coupling).
      onThresholdValuesChange({
        ...thresholdValues,
        alertConditions: next,
        severity: reconcileSeverity(thresholdValues.severity, next),
      });
    },
    [thresholdValues, onThresholdValuesChange]
  );

  const addCondition = useCallback(() => {
    const next = reconcileAlertConditionMetrics(
      [...thresholdValues.alertConditions, { id: generateId(), ...DEFAULT_ALERT_CONDITION }],
      thresholdValues.stats,
      thresholdValues.evaluations
    );
    onThresholdValuesChange({
      ...thresholdValues,
      alertConditions: next,
      severity: reconcileSeverity(thresholdValues.severity, next),
    });
  }, [thresholdValues, onThresholdValuesChange]);

  const removeCondition = useCallback(
    (index: number) => {
      const filtered = thresholdValues.alertConditions.filter((_, i) => i !== index);
      const next = reconcileAlertConditionMetrics(
        filtered.length ? filtered : [{ id: generateId(), ...DEFAULT_ALERT_CONDITION }],
        thresholdValues.stats,
        thresholdValues.evaluations
      );
      onThresholdValuesChange({
        ...thresholdValues,
        alertConditions: next,
        severity: reconcileSeverity(thresholdValues.severity, next),
      });
    },
    [thresholdValues, onThresholdValuesChange]
  );

  const updateSeverity = useCallback(
    (severity: ThresholdFormValues['severity']) => {
      onThresholdValuesChange({ ...thresholdValues, severity });
    },
    [thresholdValues, onThresholdValuesChange]
  );

  const severitySupported = isSeveritySupported(thresholdValues.alertConditions);
  // A stat/evaluation/group-by field named `severity` collides with the generated column, so
  // severity is not configurable until it is renamed. Track the exact source(s) to name them.
  const reservedSeverityLabelSources = getReservedSeverityLabelSources(
    thresholdValues.stats,
    thresholdValues.evaluations,
    thresholdValues.groupByFields
  );
  const severityLabelConflict = reservedSeverityLabelSources.length > 0;

  return (
    <>
      <EuiTitle size="xs">
        <h3>
          <FormattedMessage
            id="xpack.alertingV2.ruleBuilder.dataSource.title"
            defaultMessage="Data source"
          />
        </h3>
      </EuiTitle>
      <EuiSpacer size="m" />

      {/* ── Field-load error ── */}
      {isFieldMapError && !isLoadingFieldMap && (
        <>
          <EuiCallOut
            announceOnMount
            size="s"
            color="warning"
            title={i18n.translate('xpack.alertingV2.ruleBuilder.fieldLoadErrorTitle', {
              defaultMessage: 'Could not load fields for this data source',
            })}
          >
            <p>
              <FormattedMessage
                id="xpack.alertingV2.ruleBuilder.fieldLoadErrorBody"
                defaultMessage="Field suggestions for group-by, stat field, and time field are unavailable. You can still configure the rule manually."
              />
            </p>
          </EuiCallOut>
          <EuiSpacer size="m" />
        </>
      )}

      {/* ── Data Source ── */}
      <EuiFormRow
        label={i18n.translate('xpack.alertingV2.ruleBuilder.dataSourceLabel', {
          defaultMessage: 'Data source',
        })}
        fullWidth
      >
        <EuiComboBox
          fullWidth
          compressed
          singleSelection={{ asPlainText: true }}
          isLoading={isLoadingIndices}
          options={indexOptions}
          selectedOptions={
            thresholdValues.indexPattern ? [{ label: thresholdValues.indexPattern }] : []
          }
          onCreateOption={(val) => {
            update('indexPattern', val);
            return true;
          }}
          onChange={(opts) => update('indexPattern', opts[0]?.label ?? '')}
          customOptionText={i18n.translate('xpack.alertingV2.ruleBuilder.dataSourceCustomOption', {
            defaultMessage: 'Use {searchValue} as a data source',
            // EuiComboBox replaces {searchValue} at render time; pass the literal token through
            // i18n so FormatJS does not treat it as an ICU variable without a value.
            values: { searchValue: '{searchValue}' },
          })}
          placeholder={i18n.translate('xpack.alertingV2.ruleBuilder.dataSourcePlaceholder', {
            defaultMessage: 'Select a data source or enter an index pattern',
          })}
          data-test-subj="ruleBuilderIndexField"
        />
      </EuiFormRow>
      <EuiSpacer size="m" />

      <EuiFormRow
        label={i18n.translate('xpack.alertingV2.ruleBuilder.timeFieldLabel', {
          defaultMessage: 'Time field',
        })}
        fullWidth
      >
        <EuiSelect
          fullWidth
          compressed
          options={timeFieldOptions}
          value={thresholdValues.timeField}
          onChange={(e) => update('timeField', e.target.value)}
          data-test-subj="ruleBuilderTimeField"
        />
      </EuiFormRow>
      <EuiSpacer size="m" />

      <EuiFormRow
        label={i18n.translate('xpack.alertingV2.ruleBuilder.groupByLabel', {
          defaultMessage: 'Group by',
        })}
        fullWidth
      >
        <EuiComboBox
          fullWidth
          compressed
          options={allFields.map((name) => ({ label: name }))}
          selectedOptions={thresholdValues.groupByFields.map((f) => ({ label: f }))}
          onChange={(opts) => updateGroupByFields(opts.map((o) => o.label))}
          onCreateOption={(val) => updateGroupByFields([...thresholdValues.groupByFields, val])}
          placeholder={i18n.translate('xpack.alertingV2.ruleBuilder.groupByPlaceholder', {
            defaultMessage: 'Add group-by fields',
          })}
          data-test-subj="ruleBuilderGroupBy"
        />
      </EuiFormRow>
      <EuiSpacer size="m" />

      <EuiFormRow
        label={i18n.translate('xpack.alertingV2.ruleBuilder.filterLabel', {
          defaultMessage: 'Filter',
        })}
        labelAppend={OPTIONAL_LABEL}
        fullWidth
      >
        <EuiFieldText
          fullWidth
          compressed
          value={thresholdValues.filterQuery ?? ''}
          onChange={(e) => update('filterQuery', e.target.value || undefined)}
          placeholder={i18n.translate('xpack.alertingV2.ruleBuilder.filterPlaceholder', {
            defaultMessage: 'e.g. service.name == "api"',
          })}
          data-test-subj="ruleBuilderFilter"
        />
      </EuiFormRow>

      {/* ── Stats ── */}
      <EuiHorizontalRule margin="m" />
      <EuiTitle size="xxs">
        <h4>
          <FormattedMessage id="xpack.alertingV2.ruleBuilder.statsTitle" defaultMessage="Stats" />
        </h4>
      </EuiTitle>
      <EuiSpacer size="s" />

      {thresholdValues.stats.map((stat, idx) => {
        const isLabelInvalid = !isStatLabelValid(stat);
        const statRequiresField = AGGREGATIONS_REQUIRING_FIELD.includes(stat.aggregation);
        const isFieldInvalid = statRequiresField && !isStatFieldValid(stat);
        const hasStatRowValidationError = isLabelInvalid || isFieldInvalid;

        return (
          <React.Fragment key={stat.id}>
            <EuiPanel paddingSize="s" hasBorder>
              <EuiFlexGroup gutterSize="s" alignItems="flexStart" wrap>
                <EuiFlexItem grow={2}>
                  <EuiFormRow
                    label={i18n.translate('xpack.alertingV2.ruleBuilder.stats.aggregationLabel', {
                      defaultMessage: 'Aggregation',
                    })}
                    fullWidth
                  >
                    <EuiSelect
                      fullWidth
                      compressed
                      options={AGGREGATION_OPTIONS}
                      value={stat.aggregation}
                      onChange={(e) => {
                        const nextAgg = e.target.value as Aggregation;
                        updateStat(idx, {
                          aggregation: nextAgg,
                          ...(nextAgg === 'count' ? { field: undefined, cast: undefined } : {}),
                        });
                      }}
                      data-test-subj={`ruleBuilderStatAgg-${idx}`}
                    />
                  </EuiFormRow>
                </EuiFlexItem>
                {(statRequiresField || Boolean(stat.field)) && (
                  <EuiFlexItem grow={3}>
                    <EuiFormRow
                      label={i18n.translate('xpack.alertingV2.ruleBuilder.stats.fieldLabel', {
                        defaultMessage: 'Field',
                      })}
                      isInvalid={isFieldInvalid}
                      fullWidth
                    >
                      <EuiComboBox
                        fullWidth
                        compressed
                        singleSelection={{ asPlainText: true }}
                        options={numericFields.map((name) => ({ label: name }))}
                        selectedOptions={stat.field ? [{ label: stat.field }] : []}
                        onChange={(opts) => {
                          const nextField = opts[0]?.label;
                          const fieldType = nextField ? fieldMap[nextField]?.type : undefined;
                          updateStat(idx, {
                            field: nextField,
                            cast:
                              fieldType === 'histogram' ? 'exponential_histogram' : undefined,
                          });
                        }}
                        placeholder={i18n.translate(
                          'xpack.alertingV2.ruleBuilder.stats.fieldPlaceholder',
                          { defaultMessage: 'Select field' }
                        )}
                        isInvalid={isFieldInvalid}
                        data-test-subj={`ruleBuilderStatField-${idx}`}
                      />
                    </EuiFormRow>
                  </EuiFlexItem>
                )}
                <EuiFlexItem grow={2}>
                  <EuiFormRow
                    label={i18n.translate('xpack.alertingV2.ruleBuilder.stats.labelLabel', {
                      defaultMessage: 'Label',
                    })}
                    isInvalid={isLabelInvalid}
                    fullWidth
                  >
                    <EuiFieldText
                      fullWidth
                      compressed
                      value={stat.label}
                      onChange={(e) => updateStat(idx, { label: e.target.value })}
                      isInvalid={isLabelInvalid}
                      data-test-subj={`ruleBuilderStatLabel-${idx}`}
                    />
                  </EuiFormRow>
                </EuiFlexItem>
                {thresholdValues.stats.length > 1 && (
                  <EuiFlexItem grow={false}>
                    <EuiFormRow hasEmptyLabelSpace>
                      <EuiToolTip
                        content={i18n.translate('xpack.alertingV2.ruleBuilder.stats.removeStat', {
                          defaultMessage: 'Remove stat',
                        })}
                        disableScreenReaderOutput
                      >
                        <EuiButtonIcon
                          iconType="trash"
                          color="danger"
                          aria-label={i18n.translate(
                            'xpack.alertingV2.ruleBuilder.stats.removeStat',
                            {
                              defaultMessage: 'Remove stat',
                            }
                          )}
                          onClick={() => removeStat(idx)}
                          data-test-subj={`ruleBuilderRemoveStat-${idx}`}
                        />
                      </EuiToolTip>
                    </EuiFormRow>
                  </EuiFlexItem>
                )}
              </EuiFlexGroup>
              {/* Errors live in a second row because EuiFormRow only renders error text when
                  isInvalid is set, which would misalign sibling columns in the row above. Keep
                  grow values in sync with the input row when changing this layout. */}
              {hasStatRowValidationError && (
                <EuiFlexGroup gutterSize="s" responsive={false}>
                  <EuiFlexItem grow={2} />
                  {statRequiresField && (
                    <EuiFlexItem grow={3}>
                      {isFieldInvalid ? (
                        <EuiFormErrorText>{STAT_FIELD_REQUIRED_ERROR}</EuiFormErrorText>
                      ) : null}
                    </EuiFlexItem>
                  )}
                  <EuiFlexItem grow={2}>
                    {isLabelInvalid ? (
                      <EuiFormErrorText>{STAT_LABEL_REQUIRED_ERROR}</EuiFormErrorText>
                    ) : null}
                  </EuiFlexItem>
                  {thresholdValues.stats.length > 1 && <EuiFlexItem grow={false} />}
                </EuiFlexGroup>
              )}
              {/* Per-stat filter */}
              <EuiSpacer size="xs" />
              <EuiFormRow
                label={i18n.translate('xpack.alertingV2.ruleBuilder.stats.filterLabel', {
                  defaultMessage: 'Filter',
                })}
                labelAppend={OPTIONAL_LABEL}
                fullWidth
              >
                <EuiFieldText
                  fullWidth
                  compressed
                  value={stat.filter ?? ''}
                  onChange={(e) => updateStat(idx, { filter: e.target.value || undefined })}
                  placeholder={i18n.translate(
                    'xpack.alertingV2.ruleBuilder.stats.filterPlaceholder',
                    { defaultMessage: 'e.g. status >= 500' }
                  )}
                  data-test-subj={`ruleBuilderStatFilter-${idx}`}
                />
              </EuiFormRow>
            </EuiPanel>
            <EuiSpacer size="s" />
          </React.Fragment>
        );
      })}
      <EuiButtonEmpty
        size="s"
        iconType="plusCircle"
        onClick={addStat}
        data-test-subj="ruleBuilderAddStat"
      >
        <FormattedMessage
          id="xpack.alertingV2.ruleBuilder.stats.addStatButton"
          defaultMessage="Add stat"
        />
      </EuiButtonEmpty>

      {/* ── Evaluations ── */}
      <EuiSpacer size="m" />
      <EuiTitle size="xxs">
        <h4>
          <FormattedMessage
            id="xpack.alertingV2.ruleBuilder.evaluationsTitle"
            defaultMessage="Evaluations"
          />
        </h4>
      </EuiTitle>
      <EuiSpacer size="xs" />
      <EuiText size="xs" color="subdued">
        <FormattedMessage
          id="xpack.alertingV2.ruleBuilder.evaluationsDescription"
          defaultMessage="Define derived expressions referencing stat labels (e.g. error_rate = errors / total * 100)"
        />
      </EuiText>
      <EuiSpacer size="s" />

      {thresholdValues.evaluations.map((ev, idx) => (
        <React.Fragment key={ev.id}>
          <EuiPanel paddingSize="s" hasBorder>
            <EuiFlexGroup gutterSize="s">
              <EuiFlexItem grow={2}>
                <EuiFormRow
                  label={i18n.translate('xpack.alertingV2.ruleBuilder.evaluations.labelLabel', {
                    defaultMessage: 'Label',
                  })}
                  fullWidth
                >
                  <EuiFieldText
                    fullWidth
                    compressed
                    value={ev.label}
                    onChange={(e) => updateEvaluation(idx, { label: e.target.value })}
                    data-test-subj={`ruleBuilderEvalLabel-${idx}`}
                  />
                </EuiFormRow>
              </EuiFlexItem>
              <EuiFlexItem grow={4}>
                <EvaluationExpressionField
                  index={idx}
                  currentEvaluation={ev}
                  onChange={(expression) => updateEvaluation(idx, { expression })}
                  stats={thresholdValues.stats}
                  evaluations={thresholdValues.evaluations}
                  evaluationInvalidRefs={evaluationInvalidRefs}
                />
              </EuiFlexItem>
              <EuiFlexItem grow={false} style={{ justifyContent: 'center' }}>
                <EuiToolTip
                  content={i18n.translate(
                    'xpack.alertingV2.ruleBuilder.evaluations.removeEvaluation',
                    { defaultMessage: 'Remove evaluation' }
                  )}
                  disableScreenReaderOutput
                >
                  <EuiButtonIcon
                    iconType="trash"
                    color="danger"
                    aria-label={i18n.translate(
                      'xpack.alertingV2.ruleBuilder.evaluations.removeEvaluation',
                      { defaultMessage: 'Remove evaluation' }
                    )}
                    onClick={() => removeEvaluation(idx)}
                    data-test-subj={`ruleBuilderRemoveEval-${idx}`}
                  />
                </EuiToolTip>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiPanel>
          <EuiSpacer size="s" />
        </React.Fragment>
      ))}
      <EuiButtonEmpty
        size="s"
        iconType="plusCircle"
        onClick={addEvaluation}
        data-test-subj="ruleBuilderAddEvaluation"
      >
        <FormattedMessage
          id="xpack.alertingV2.ruleBuilder.evaluations.addButton"
          defaultMessage="Add evaluation"
        />
      </EuiButtonEmpty>

      {/* ── Alert Conditions ── */}
      <EuiSpacer size="m" />
      <EuiTitle size="xxs">
        <h4>
          <FormattedMessage
            id="xpack.alertingV2.ruleBuilder.thresholdConditionsTitle"
            defaultMessage="Threshold conditions"
          />
        </h4>
      </EuiTitle>
      <EuiSpacer size="s" />

      {thresholdValues.alertConditions.length > 1 && (
        <>
          <EuiButtonGroup
            legend={i18n.translate('xpack.alertingV2.ruleBuilder.alertConditions.operatorLegend', {
              defaultMessage: 'Condition join operator',
            })}
            options={CONDITION_OPERATOR_OPTIONS}
            idSelected={thresholdValues.conditionOperator}
            onChange={(id) => update('conditionOperator', id as 'AND' | 'OR')}
            buttonSize="compressed"
            data-test-subj="ruleBuilderConditionOperator"
          />
          <EuiSpacer size="s" />
        </>
      )}

      {thresholdValues.alertConditions.map((condition, idx) => {
        const isBetween =
          condition.comparator === 'between' || condition.comparator === 'not_between';
        return (
          <React.Fragment key={condition.id}>
            <EuiPanel paddingSize="s" hasBorder>
              <EuiFlexGroup gutterSize="s" alignItems="flexEnd" wrap>
                <EuiFlexItem grow={2}>
                  <EuiFormRow
                    label={i18n.translate(
                      'xpack.alertingV2.ruleBuilder.alertConditions.metricLabel',
                      { defaultMessage: 'When' }
                    )}
                    fullWidth
                  >
                    <EuiSelect
                      fullWidth
                      compressed
                      options={metricOptions.map((m) => ({ value: m, text: m }))}
                      value={condition.metric}
                      onChange={(e) => updateCondition(idx, { metric: e.target.value })}
                      data-test-subj={`ruleBuilderConditionMetric-${idx}`}
                    />
                  </EuiFormRow>
                </EuiFlexItem>
                <EuiFlexItem grow={2}>
                  <EuiFormRow
                    label={i18n.translate(
                      'xpack.alertingV2.ruleBuilder.alertConditions.comparatorLabel',
                      { defaultMessage: 'Is' }
                    )}
                    fullWidth
                  >
                    <EuiSelect
                      fullWidth
                      compressed
                      options={COMPARATOR_OPTIONS}
                      value={condition.comparator}
                      onChange={(e) =>
                        updateCondition(idx, { comparator: e.target.value as Comparator })
                      }
                      data-test-subj={`ruleBuilderConditionComparator-${idx}`}
                    />
                  </EuiFormRow>
                </EuiFlexItem>
                <EuiFlexItem grow={1}>
                  <EuiFormRow
                    label={i18n.translate(
                      'xpack.alertingV2.ruleBuilder.alertConditions.thresholdLabel',
                      { defaultMessage: isBetween ? 'From' : 'Value' }
                    )}
                    fullWidth
                  >
                    <EuiFieldNumber
                      fullWidth
                      compressed
                      value={condition.threshold[0] ?? 0}
                      onChange={(e) =>
                        updateCondition(idx, {
                          threshold: isBetween
                            ? [parseFloat(e.target.value) || 0, condition.threshold[1] ?? 0]
                            : [parseFloat(e.target.value) || 0],
                        })
                      }
                      data-test-subj={`ruleBuilderConditionThreshold-${idx}`}
                    />
                  </EuiFormRow>
                </EuiFlexItem>
                {isBetween && (
                  <EuiFlexItem grow={1}>
                    <EuiFormRow
                      label={i18n.translate(
                        'xpack.alertingV2.ruleBuilder.alertConditions.thresholdToLabel',
                        { defaultMessage: 'To' }
                      )}
                      fullWidth
                    >
                      <EuiFieldNumber
                        fullWidth
                        compressed
                        value={condition.threshold[1] ?? 0}
                        onChange={(e) =>
                          updateCondition(idx, {
                            threshold: [
                              condition.threshold[0] ?? 0,
                              parseFloat(e.target.value) || 0,
                            ],
                          })
                        }
                        data-test-subj={`ruleBuilderConditionThresholdTo-${idx}`}
                      />
                    </EuiFormRow>
                  </EuiFlexItem>
                )}
                {thresholdValues.alertConditions.length > 1 && (
                  <EuiFlexItem grow={false}>
                    <EuiToolTip
                      content={i18n.translate(
                        'xpack.alertingV2.ruleBuilder.alertConditions.removeCondition',
                        { defaultMessage: 'Remove condition' }
                      )}
                      disableScreenReaderOutput
                    >
                      <EuiButtonIcon
                        iconType="trash"
                        color="danger"
                        aria-label={i18n.translate(
                          'xpack.alertingV2.ruleBuilder.alertConditions.removeCondition',
                          { defaultMessage: 'Remove condition' }
                        )}
                        onClick={() => removeCondition(idx)}
                        data-test-subj={`ruleBuilderRemoveCondition-${idx}`}
                      />
                    </EuiToolTip>
                  </EuiFlexItem>
                )}
              </EuiFlexGroup>
              {severitySupported &&
                (severityLabelConflict ? (
                  <>
                    <EuiHorizontalRule margin="s" />
                    <EuiCallOut
                      announceOnMount
                      size="s"
                      color="primary"
                      iconType="info"
                      title={SEVERITY_RESERVED_LABEL_NOTICE(reservedSeverityLabelSources)}
                      data-test-subj="ruleBuilderSeverityReservedLabelCallout"
                    />
                  </>
                ) : (
                  <SeveritySection
                    severity={thresholdValues.severity}
                    alertConditions={thresholdValues.alertConditions}
                    onChange={updateSeverity}
                  />
                ))}
            </EuiPanel>
            <EuiSpacer size="s" />
          </React.Fragment>
        );
      })}
      <EuiButtonEmpty
        size="s"
        iconType="plusCircle"
        onClick={addCondition}
        data-test-subj="ruleBuilderAddCondition"
      >
        <FormattedMessage
          id="xpack.alertingV2.ruleBuilder.alertConditions.addButton"
          defaultMessage="Add condition"
        />
      </EuiButtonEmpty>

      {/* ── Non-configurable severity notice ── */}
      {!severitySupported && (
        <>
          <EuiSpacer size="s" />
          <EuiCallOut
            announceOnMount
            size="s"
            color="primary"
            iconType="info"
            title={i18n.translate('xpack.alertingV2.ruleBuilder.severity.singleConditionOnly', {
              defaultMessage:
                'Severity is not configurable when multiple threshold conditions are defined.',
            })}
            data-test-subj="ruleBuilderSeverityDisabledCallout"
          />
        </>
      )}
    </>
  );
};
