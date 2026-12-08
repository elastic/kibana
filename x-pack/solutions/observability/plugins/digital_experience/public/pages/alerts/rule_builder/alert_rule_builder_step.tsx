/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useRef } from 'react';
import { useFormContext } from 'react-hook-form';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiButtonGroup,
  EuiFieldNumber,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiIconTip,
  EuiSelect,
  EuiSpacer,
  EuiSuperSelect,
  EuiText,
} from '@elastic/eui';
import type { FormValues, RuleBuilderStepProps } from '@kbn/alerting-v2-rule-form';
import { ENVIRONMENT_ALL_VALUE } from '@kbn/apm-types';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';
import { getAlertTemplateDefaults } from '../../../../common/alert_templates';
import { CORE_WEB_VITAL_THRESHOLDS } from '../../../../common/core_web_vitals';
import { OVERVIEW_FILTER_NAMES, type OverviewFilters } from '../../../../common/overview_filters';
import {
  ALERT_GROUP_BY_FIELDS,
  ALERT_WEB_VITALS,
  MAX_ALERT_PREVIEW_LOOKBACK,
  MOBILE_FREEZE_KINDS,
  TRAFFIC_DROP_METRICS,
  durationToMs,
  getAlertTemplateComparison,
  type AlertGroupByField,
  type AlertPreviewRow,
  type AlertTemplateId,
  type AlertWebVital,
  type MobileFreezeKind,
  type TrafficDropMetric,
} from '../../../../common/types/alerts';
import {
  ALERT_TEMPLATE_DESCRIPTIONS,
  ALERT_TEMPLATE_LABELS,
  formatAlertValue,
  getFreezeKindLabel,
  getGroupByLabel,
  getMinSamplesCopy,
  getThresholdUnitLabel,
  isPercentageTemplate,
  thresholdToDisplayNumber,
} from '../alert_template_meta';
import { AlertRulePreviewPanel } from './alert_rule_preview_panel';
import { ApplicationPicker } from './application_picker';
import {
  getTemplateChoices,
  isBuilderRecoveryValid,
  parseBuilderMinSamples,
  parseBuilderThreshold,
  type AlertRuleBuilderState,
} from './builder_state';
import { useAlertRuleData } from './use_alert_rule_data';
import { useAlertRulePreview } from './use_alert_rule_preview';
import { useSyncRuleForm } from './use_sync_rule_form';

const MAX_PREVIEW_LOOKBACK_MS = durationToMs(MAX_ALERT_PREVIEW_LOOKBACK) ?? 0;

const withTemplateDefaults = (
  state: AlertRuleBuilderState,
  { onlyMissing = false }: { onlyMissing?: boolean } = {}
): AlertRuleBuilderState => {
  const defaults = getAlertTemplateDefaults(state.templateId, {
    vital: state.vital,
    freezeKind: state.freezeKind,
  });
  const threshold =
    onlyMissing && state.threshold !== ''
      ? state.threshold
      : String(thresholdToDisplayNumber(state.templateId, defaults.threshold));
  return {
    ...state,
    threshold,
    // A recovery threshold of another template's unit or direction would be meaningless.
    ...(state.recoveryThreshold !== undefined && !onlyMissing
      ? { recoveryThreshold: threshold }
      : {}),
    minSamples:
      onlyMissing && state.minSamples !== '' ? state.minSamples : String(defaults.minSamples),
  };
};

const getThresholdError = (state: AlertRuleBuilderState): string | undefined => {
  if (parseBuilderThreshold(state) === undefined) {
    return i18n.translate('xpack.digitalExperience.alerts.createFlyout.thresholdInvalid', {
      defaultMessage: 'Enter a valid non-negative threshold.',
    });
  }
  if (!isBuilderRecoveryValid(state)) {
    return i18n.translate('xpack.digitalExperience.alerts.createFlyout.thresholdPastRecovery', {
      defaultMessage: 'The threshold can’t be past the recovery threshold of this rule.',
    });
  }
  return undefined;
};

const summarizeScope = (state: AlertRuleBuilderState): string[] => {
  const pills: string[] = [];
  if (state.environment && state.environment !== ENVIRONMENT_ALL_VALUE) {
    pills.push(`env: ${state.environment}`);
  }
  if (state.osName) {
    pills.push(`os: ${state.osName}`);
  }
  if (state.release) {
    pills.push(`release: ${state.release}`);
  }
  const filters: OverviewFilters = state.filters ?? {};
  for (const name of OVERVIEW_FILTER_NAMES) {
    for (const item of filters[name] ?? []) {
      pills.push(`${item.exclude ? 'NOT ' : ''}${name}: ${item.value}`);
    }
  }
  return pills;
};

/** The Digital Experience rule builder step: a template over one application, with a preview. */
export const AlertRuleBuilderStep = ({
  state: flyoutState,
  dispatch,
  builderState: state,
  setBuilderState,
  initBuilderState,
}: RuleBuilderStepProps<AlertRuleBuilderState>) => {
  const { watch } = useFormContext<FormValues>();
  const lookback = watch('schedule.lookback');

  // Seeds the template's defaults into a fresh state once; clearing the fields later is an edit.
  const hasSeededDefaults = useRef(false);
  useEffect(() => {
    if (hasSeededDefaults.current) {
      return;
    }
    hasSeededDefaults.current = true;
    if (state.threshold === '' || state.minSamples === '') {
      initBuilderState(withTemplateDefaults(state, { onlyMissing: true }));
    }
  }, [state, initBuilderState]);

  const update = (patch: Partial<AlertRuleBuilderState>) => setBuilderState({ ...state, ...patch });
  const updateWithDefaults = (patch: Partial<AlertRuleBuilderState>) =>
    setBuilderState(withTemplateDefaults({ ...state, ...patch }));

  const { templateId, vital, metric, freezeKind, isMobile } = state;
  const { input, rule } = useAlertRuleData(state);
  useSyncRuleForm({ rule, queryCommitted: flyoutState.queryCommitted, dispatch });

  const lookbackMs = lookback ? durationToMs(lookback) : undefined;
  const previewLookback =
    lookbackMs !== undefined && lookbackMs <= MAX_PREVIEW_LOOKBACK_MS
      ? lookback
      : MAX_ALERT_PREVIEW_LOOKBACK;
  const previewInput = useMemo(() => {
    if (!input) {
      return null;
    }
    const { recoveryThreshold: _, ...breachInput } = input;
    return { ...breachInput, lookback: previewLookback };
  }, [input, previewLookback]);
  const preview = useAlertRulePreview(
    previewInput,
    `${templateId}:${vital}:${metric}:${freezeKind}`
  );

  const thresholdError = getThresholdError(state);
  const parsedMinSamples = parseBuilderMinSamples(state);
  const minSamplesCopy = getMinSamplesCopy(templateId, metric);
  const comparison = getAlertTemplateComparison(templateId);
  const unitLabel = getThresholdUnitLabel({ templateId, vital, metric });
  const scopePills = useMemo(() => summarizeScope(state), [state]);

  const worstRow = useMemo(() => {
    let worst: AlertPreviewRow | undefined;
    for (const row of preview.preview?.rows ?? []) {
      if (
        row.value !== null &&
        (worst === undefined ||
          worst.value === null ||
          (comparison === 'gt' ? row.value > worst.value : row.value < worst.value))
      ) {
        worst = row;
      }
    }
    return worst;
  }, [preview.preview, comparison]);

  const thresholdHelp = useMemo(() => {
    const parts: string[] = [];
    if (templateId === 'web_vital') {
      const { good, needsImprovement } = CORE_WEB_VITAL_THRESHOLDS[vital];
      parts.push(
        i18n.translate('xpack.digitalExperience.alerts.createFlyout.vitalRatingHelp', {
          defaultMessage: 'Good ≤ {good}, poor > {poor}',
          values: {
            good: formatAlertValue({ templateId, value: good, vital }),
            poor: formatAlertValue({ templateId, value: needsImprovement, vital }),
          },
        })
      );
    }
    if (worstRow && worstRow.value !== null) {
      const group = Object.values(worstRow.groupValues).join(', ');
      const value = formatAlertValue({
        templateId,
        value: worstRow.value,
        vital: templateId === 'web_vital' ? vital : undefined,
      });
      parts.push(
        group
          ? i18n.translate('xpack.digitalExperience.alerts.createFlyout.worstRecentGroupHelp', {
              defaultMessage: 'Worst recent: {value} ({group})',
              values: { value, group },
            })
          : i18n.translate('xpack.digitalExperience.alerts.createFlyout.worstRecentHelp', {
              defaultMessage: 'Worst recent: {value}',
              values: { value },
            })
      );
    }
    return parts.length > 0 ? parts.join(' · ') : undefined;
  }, [templateId, vital, worstRow]);

  const templateOptions = useMemo(
    () =>
      getTemplateChoices(isMobile).map((id) => ({
        value: id,
        inputDisplay: ALERT_TEMPLATE_LABELS[id],
        dropdownDisplay: (
          <>
            <strong>{ALERT_TEMPLATE_LABELS[id]}</strong>
            <EuiText size="s" color="subdued">
              <p>{ALERT_TEMPLATE_DESCRIPTIONS[id]}</p>
            </EuiText>
          </>
        ),
        'data-test-subj': `digitalExperienceAlertTemplateOption-${id}`,
      })),
    [isMobile]
  );

  const groupByIdMap = useMemo<Record<AlertGroupByField, boolean>>(
    () => ({
      page: state.groupBy.includes('page'),
      version: state.groupBy.includes('version'),
      environment: state.groupBy.includes('environment'),
    }),
    [state.groupBy]
  );

  const templateSubSelect = (() => {
    switch (templateId) {
      case 'web_vital':
        return (
          <EuiFormRow
            label={i18n.translate('xpack.digitalExperience.alerts.createFlyout.vitalLabel', {
              defaultMessage: 'Core Web Vital',
            })}
            fullWidth
          >
            <EuiSelect
              fullWidth
              data-test-subj="digitalExperienceAlertVitalSelect"
              value={vital}
              options={ALERT_WEB_VITALS.map((item) => ({ value: item, text: item.toUpperCase() }))}
              onChange={(event) =>
                updateWithDefaults({ vital: event.target.value as AlertWebVital })
              }
            />
          </EuiFormRow>
        );
      case 'traffic_drop':
        return (
          <EuiFormRow
            label={i18n.translate('xpack.digitalExperience.alerts.createFlyout.metricLabel', {
              defaultMessage: 'Traffic metric',
            })}
            fullWidth
          >
            <EuiSelect
              fullWidth
              data-test-subj="digitalExperienceAlertMetricSelect"
              value={metric}
              options={TRAFFIC_DROP_METRICS.map((item) => ({
                value: item,
                text:
                  item === 'page_loads'
                    ? i18n.translate(
                        'xpack.digitalExperience.alerts.createFlyout.metricPageLoads',
                        { defaultMessage: 'Page loads' }
                      )
                    : i18n.translate('xpack.digitalExperience.alerts.createFlyout.metricSessions', {
                        defaultMessage: 'Sessions',
                      }),
              }))}
              onChange={(event) => update({ metric: event.target.value as TrafficDropMetric })}
            />
          </EuiFormRow>
        );
      case 'mobile_freeze_rate':
        return (
          <EuiFormRow
            label={i18n.translate('xpack.digitalExperience.alerts.createFlyout.freezeKindLabel', {
              defaultMessage: 'Freeze type',
            })}
            fullWidth
          >
            <EuiSelect
              fullWidth
              data-test-subj="digitalExperienceAlertFreezeKindSelect"
              value={freezeKind}
              options={MOBILE_FREEZE_KINDS.map((kind) => ({
                value: kind,
                text: getFreezeKindLabel(kind),
              }))}
              onChange={(event) =>
                updateWithDefaults({ freezeKind: event.target.value as MobileFreezeKind })
              }
            />
          </EuiFormRow>
        );
      default:
        return null;
    }
  })();

  return (
    <>
      <ApplicationPicker
        serviceName={state.serviceName}
        isMobile={isMobile}
        onChange={(application) => {
          if (
            application.serviceName === state.serviceName &&
            application.isMobile === state.isMobile
          ) {
            return;
          }
          // The view's scope belongs to the application it was opened from.
          const templateChoices = getTemplateChoices(application.isMobile);
          updateWithDefaults({
            serviceName: application.serviceName,
            isMobile: application.isMobile,
            templateId: templateChoices.includes(templateId) ? templateId : templateChoices[0],
            environment: undefined,
            filters: undefined,
            osName: undefined,
            release: undefined,
            errorGroup: undefined,
            scopeToErrorGroup: false,
            kuery: undefined,
            hasUnsupportedFilters: false,
          });
        }}
      />

      {scopePills.length > 0 && (
        <>
          <EuiSpacer size="s" />
          <EuiFlexGroup gutterSize="xs" wrap responsive={false}>
            {scopePills.map((pill) => (
              <EuiFlexItem key={pill} grow={false}>
                <EuiBadge color="hollow">{pill}</EuiBadge>
              </EuiFlexItem>
            ))}
          </EuiFlexGroup>
        </>
      )}

      {state.hasUnsupportedFilters ? (
        <>
          <EuiSpacer size="m" />
          <KbnWarningCallout
            size="s"
            title={i18n.translate(
              'xpack.digitalExperience.alerts.createFlyout.filtersIgnoredTitle',
              {
                defaultMessage: 'Some filters of this view are not applied to this alert',
              }
            )}
            text={i18n.translate('xpack.digitalExperience.alerts.createFlyout.filtersIgnoredBody', {
              defaultMessage:
                'Alert rules can only apply the browser, OS and country of this view, so the rule monitors {serviceName} with only the filters shown above.',
              values: { serviceName: state.serviceName },
            })}
            data-test-subj="digitalExperienceAlertFiltersIgnored"
          />
        </>
      ) : (
        state.kuery && (
          <>
            <EuiSpacer size="m" />
            <KbnWarningCallout
              size="s"
              title={i18n.translate(
                'xpack.digitalExperience.alerts.createFlyout.kueryIgnoredTitle',
                { defaultMessage: 'The search query is not applied to this alert' }
              )}
              text={i18n.translate('xpack.digitalExperience.alerts.createFlyout.kueryIgnoredBody', {
                defaultMessage:
                  'Alert rules can’t use the KQL search of this view, so the rule monitors {serviceName} with only the filters shown above.',
                values: { serviceName: state.serviceName },
              })}
              data-test-subj="digitalExperienceAlertKueryIgnored"
            />
          </>
        )
      )}

      <EuiSpacer size="m" />
      <EuiFlexGroup gutterSize="m">
        <EuiFlexItem grow={2}>
          <EuiFormRow
            label={i18n.translate('xpack.digitalExperience.alerts.createFlyout.templateLabel', {
              defaultMessage: 'Template',
            })}
            fullWidth
          >
            <EuiSuperSelect
              fullWidth
              data-test-subj="digitalExperienceAlertTemplateSelect"
              valueOfSelected={templateId}
              options={templateOptions}
              onChange={(next: AlertTemplateId) => updateWithDefaults({ templateId: next })}
            />
          </EuiFormRow>
        </EuiFlexItem>
        {templateSubSelect && <EuiFlexItem grow={1}>{templateSubSelect}</EuiFlexItem>}
      </EuiFlexGroup>

      {templateId === 'error_group_spike' && state.errorGroup && (
        <EuiFormRow
          label={i18n.translate('xpack.digitalExperience.alerts.createFlyout.errorScopeLabel', {
            defaultMessage: 'Error group scope',
          })}
          fullWidth
        >
          <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiBadge color={state.scopeToErrorGroup ? 'primary' : 'hollow'}>
                {state.errorGroup.errorType ||
                  i18n.translate('xpack.digitalExperience.alerts.createFlyout.unknownError', {
                    defaultMessage: 'Unknown error type',
                  })}
              </EuiBadge>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                data-test-subj="digitalExperienceAlertErrorScopeToggle"
                size="xs"
                onClick={() => update({ scopeToErrorGroup: !state.scopeToErrorGroup })}
              >
                {state.scopeToErrorGroup
                  ? i18n.translate(
                      'xpack.digitalExperience.alerts.createFlyout.watchAllErrorGroups',
                      { defaultMessage: 'Watch all error groups instead' }
                    )
                  : i18n.translate(
                      'xpack.digitalExperience.alerts.createFlyout.scopeToThisErrorGroup',
                      { defaultMessage: 'Scope to this error group' }
                    )}
              </EuiButtonEmpty>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFormRow>
      )}

      <EuiSpacer size="m" />
      <EuiFlexGroup gutterSize="m">
        <EuiFlexItem grow={2}>
          <EuiFormRow
            label={
              comparison === 'gt'
                ? i18n.translate('xpack.digitalExperience.alerts.comparison.above', {
                    defaultMessage: 'Alert when above',
                  })
                : i18n.translate('xpack.digitalExperience.alerts.comparison.below', {
                    defaultMessage: 'Alert when below',
                  })
            }
            helpText={thresholdHelp}
            isInvalid={thresholdError !== undefined}
            error={thresholdError}
            fullWidth
          >
            <EuiFieldNumber
              isInvalid={thresholdError !== undefined}
              fullWidth
              data-test-subj="digitalExperienceAlertThresholdInput"
              value={state.threshold}
              min={0}
              max={isPercentageTemplate(templateId) ? 100 : undefined}
              step="any"
              append={unitLabel}
              onChange={(event) => update({ threshold: event.target.value })}
            />
          </EuiFormRow>
        </EuiFlexItem>
        <EuiFlexItem grow={1}>
          {minSamplesCopy && (
            <EuiFormRow
              label={
                <span>
                  {minSamplesCopy.label}{' '}
                  <EuiIconTip
                    type="question"
                    color="subdued"
                    size="s"
                    content={minSamplesCopy.help}
                  />
                </span>
              }
              isInvalid={parsedMinSamples === undefined}
              error={
                parsedMinSamples === undefined
                  ? i18n.translate(
                      'xpack.digitalExperience.alerts.createFlyout.minSamplesInvalid',
                      { defaultMessage: 'Enter a whole number of at least 1.' }
                    )
                  : undefined
              }
              fullWidth
            >
              <EuiFieldNumber
                isInvalid={parsedMinSamples === undefined}
                fullWidth
                data-test-subj="digitalExperienceAlertMinSamplesInput"
                value={state.minSamples}
                min={1}
                step={1}
                onChange={(event) => update({ minSamples: event.target.value })}
              />
            </EuiFormRow>
          )}
        </EuiFlexItem>
      </EuiFlexGroup>

      <EuiSpacer size="m" />
      <EuiFormRow
        label={i18n.translate('xpack.digitalExperience.alerts.createFlyout.groupByLabel', {
          defaultMessage: 'Group alerts by',
        })}
        helpText={i18n.translate('xpack.digitalExperience.alerts.createFlyout.groupByHelp', {
          defaultMessage:
            'Alerts are always grouped by application. Select dimensions to get a separate alert per value.',
        })}
        fullWidth
      >
        <EuiButtonGroup
          type="multi"
          legend={i18n.translate('xpack.digitalExperience.alerts.createFlyout.groupByLabel', {
            defaultMessage: 'Group alerts by',
          })}
          options={ALERT_GROUP_BY_FIELDS.map((field) => ({
            id: field,
            label: getGroupByLabel(field, isMobile),
            'data-test-subj': `digitalExperienceAlertGroupBy-${field}`,
          }))}
          idToSelectedMap={groupByIdMap}
          onChange={(id) => {
            const field = id as AlertGroupByField;
            update({
              groupBy: state.groupBy.includes(field)
                ? state.groupBy.filter((item) => item !== field)
                : [...state.groupBy, field],
            });
          }}
        />
      </EuiFormRow>

      {state.serviceName && (
        <>
          <EuiSpacer size="l" />
          <AlertRulePreviewPanel
            {...preview}
            templateId={templateId}
            vital={vital}
            minSamples={parsedMinSamples}
            lookback={previewLookback}
          />
        </>
      )}
    </>
  );
};
