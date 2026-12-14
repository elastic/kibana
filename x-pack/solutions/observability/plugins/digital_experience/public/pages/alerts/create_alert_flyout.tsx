/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState, type ReactNode } from 'react';
import {
  EuiAccordion,
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiButtonGroup,
  EuiCallOut,
  EuiCodeBlock,
  EuiFieldNumber,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiForm,
  EuiFormRow,
  EuiIconTip,
  EuiSelect,
  EuiSpacer,
  EuiSuperSelect,
  EuiSwitch,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { getBreachEsqlQuery } from '@kbn/alerting-v2-schemas';
import { ENVIRONMENT_ALL_VALUE, getEnvironmentLabel } from '@kbn/apm-types';
import { getSpaceIdFromPath } from '@kbn/core-spaces-common';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { KbnWarningCallout } from '@kbn/ui-callout';
import {
  buildAlertRuleData,
  getAlertTemplateDefaults,
  isMobileAlertTemplate,
} from '../../../common/alert_templates';
import { CORE_WEB_VITAL_THRESHOLDS } from '../../../common/core_web_vitals';
import { OVERVIEW_FILTER_NAMES, type OverviewFilters } from '../../../common/overview_filters';
import {
  ALERT_GROUP_BY_FIELDS,
  ALERT_WEB_VITALS,
  DIGITAL_EXPERIENCE_ALERT_TAG,
  MOBILE_FREEZE_KINDS,
  RELEASE_REGRESSION_METRICS,
  TRAFFIC_DROP_METRICS,
  durationToMs,
  getAlertTemplateComparison,
  isAlertLookback,
  type AlertGroupByField,
  type AlertLookback,
  type AlertPreviewRow,
  type AlertTemplateId,
  type AlertWebVital,
  type CreateAlertRuleInput,
  type MobileFreezeKind,
  type ReleaseRegressionMetric,
  type TrafficDropMetric,
} from '../../../common/types/alerts';
import {
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
  DIGITAL_EXPERIENCE_EBT_ELEMENTS,
} from '../../ebt_constants';
import { useApiClient } from '../../hooks/use_api_client';
import { useDiscoverHref } from '../../hooks/use_discover_href';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { useOverviewKuery } from '../../hooks/use_overview_search';
import { AlertRulePreviewPanel } from './alert_rule_preview_panel';
import {
  ALERT_EVERY_OPTIONS,
  ALERT_LOOKBACK_OPTIONS,
  ALERT_TEMPLATE_DESCRIPTIONS,
  ALERT_TEMPLATE_LABELS,
  MOBILE_ALERT_TEMPLATES,
  WEB_ALERT_TEMPLATES,
  displayNumberToThreshold,
  formatAlertValue,
  formatReleaseGroup,
  getFreezeKindLabel,
  getGroupByLabel,
  getMinSamplesCopy,
  getThresholdUnitLabel,
  isPercentageTemplate,
  thresholdToDisplayNumber,
} from './alert_template_meta';
import type { CreateAlertPrefill } from './create_alert_context';
import { RoutingTagsField } from './routing_tags_field';
import { useAlertRulePreview } from './use_alert_rule_preview';

const AlertFormSection = ({ title, children }: { title: string; children: ReactNode }) => (
  <>
    <EuiTitle size="xxs">
      <h3>{title}</h3>
    </EuiTitle>
    <EuiSpacer size="s" />
    {children}
  </>
);

const summarizeFilters = (filters: OverviewFilters | undefined): string[] => {
  if (!filters) {
    return [];
  }
  const pills: string[] = [];
  for (const name of OVERVIEW_FILTER_NAMES) {
    const values = filters[name];
    if (!values?.length) {
      continue;
    }
    for (const item of values) {
      pills.push(`${item.exclude ? 'NOT ' : ''}${name}: ${item.value}`);
    }
  }
  return pills;
};

// Neither relative increases nor exceptions per page view are bounded by 100%.
const hasMaxPercentCeiling = (templateId: AlertTemplateId): boolean =>
  isPercentageTemplate(templateId) && isMobileAlertTemplate(templateId);

const parseThresholdValue = (templateId: AlertTemplateId, raw: string): number | undefined => {
  if (raw.trim() === '') {
    return undefined;
  }
  const numeric = Number(raw);
  if (!Number.isFinite(numeric) || numeric < 0) {
    return undefined;
  }
  const converted = displayNumberToThreshold(templateId, numeric);
  if (templateId === 'release_regression' && converted === 0) {
    return undefined;
  }
  return hasMaxPercentCeiling(templateId) && converted > 1 ? undefined : converted;
};

/** Shared Create Alert flyout prefilled from any Digital Experience view, with live preview and ES|QL. */
export function CreateAlertFlyout({
  prefill,
  onClose,
  onCreated,
}: {
  prefill: CreateAlertPrefill;
  onClose: () => void;
  onCreated: () => void;
}) {
  const apiClient = useApiClient();
  const { http, notifications, alertingVTwo } = useKibanaServices();
  const { kuery: overviewKuery } = useOverviewKuery();
  const [isHandedOff, setIsHandedOff] = useState<boolean>(false);
  const flyoutTitleId = useGeneratedHtmlId({ prefix: 'digitalExperienceCreateAlertTitle' });
  const queryAccordionId = useGeneratedHtmlId({ prefix: 'digitalExperienceAlertQuery' });

  const isMobile =
    prefill.isMobile ??
    (prefill.templateId !== undefined && isMobileAlertTemplate(prefill.templateId));
  const kuery = isMobile ? prefill.kuery : overviewKuery;
  const templateChoices = isMobile ? MOBILE_ALERT_TEMPLATES : WEB_ALERT_TEMPLATES;
  const initialTemplate: AlertTemplateId =
    prefill.templateId && templateChoices.includes(prefill.templateId)
      ? prefill.templateId
      : templateChoices[0];
  const initialVital: AlertWebVital = prefill.vital ?? 'lcp';
  const initialMetric: TrafficDropMetric = prefill.metric ?? 'sessions';
  const initialFreezeKind: MobileFreezeKind = prefill.freezeKind ?? 'anr';
  const initialDefaults = getAlertTemplateDefaults(initialTemplate, {
    vital: initialVital,
    freezeKind: initialFreezeKind,
  });

  const [templateId, setTemplateId] = useState<AlertTemplateId>(initialTemplate);
  const isReleaseRegression = templateId === 'release_regression';
  const [vital, setVital] = useState<AlertWebVital>(initialVital);
  const [metric, setMetric] = useState<TrafficDropMetric>(initialMetric);
  const [releaseMetric, setReleaseMetric] = useState<ReleaseRegressionMetric>(
    initialTemplate === 'js_error_rate' ? 'js_error_rate' : initialVital
  );
  const [freezeKind, setFreezeKind] = useState<MobileFreezeKind>(initialFreezeKind);
  const [thresholdInput, setThresholdInput] = useState<string>(
    String(
      thresholdToDisplayNumber(initialTemplate, prefill.threshold ?? initialDefaults.threshold)
    )
  );
  const [useCustomRecovery, setUseCustomRecovery] = useState<boolean>(false);
  const [recoveryThresholdInput, setRecoveryThresholdInput] = useState<string>('');
  const [minSamplesInput, setMinSamplesInput] = useState<string>(
    String(initialDefaults.minSamples)
  );
  const [every, setEvery] = useState<string>(initialDefaults.every);
  const [lookback, setLookback] = useState<AlertLookback>(initialDefaults.lookback);
  const [groupBy, setGroupBy] = useState<AlertGroupByField[]>(
    prefill.groupBy ? [...prefill.groupBy] : []
  );
  const [name, setName] = useState<string>(prefill.name ?? '');
  const [routingTags, setRoutingTags] = useState<string[]>([DIGITAL_EXPERIENCE_ALERT_TAG]);
  const [includeErrorGroupScope, setIncludeErrorGroupScope] = useState<boolean>(
    prefill.errorType !== undefined || prefill.errorGroupId !== undefined
  );
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const { errorGroupId } = prefill;

  const applyTemplateDefaults = useCallback(
    (
      nextTemplate: AlertTemplateId,
      options?: { vital?: AlertWebVital; freezeKind?: MobileFreezeKind }
    ) => {
      const defaults = getAlertTemplateDefaults(nextTemplate, options);
      const nextThreshold = String(thresholdToDisplayNumber(nextTemplate, defaults.threshold));
      setThresholdInput(nextThreshold);
      if (useCustomRecovery) {
        setRecoveryThresholdInput(nextThreshold);
      }
      setMinSamplesInput(String(defaults.minSamples));
      setEvery(defaults.every);
      setLookback(defaults.lookback);
    },
    [useCustomRecovery]
  );

  const handleTemplateChange = (nextTemplate: AlertTemplateId) => {
    setTemplateId(nextTemplate);
    if (nextTemplate === 'release_regression') {
      setUseCustomRecovery(false);
    }
    applyTemplateDefaults(nextTemplate, { vital, freezeKind });
  };

  const handleVitalChange = (nextVital: AlertWebVital) => {
    setVital(nextVital);
    applyTemplateDefaults('web_vital', { vital: nextVital });
  };

  const handleFreezeKindChange = (nextKind: MobileFreezeKind) => {
    setFreezeKind(nextKind);
    applyTemplateDefaults('mobile_freeze_rate', { freezeKind: nextKind });
  };

  const comparison = getAlertTemplateComparison(templateId);
  const parsedThreshold = useMemo(
    () => parseThresholdValue(templateId, thresholdInput),
    [templateId, thresholdInput]
  );
  const parsedRecoveryThreshold = useMemo(() => {
    if (!useCustomRecovery) {
      return undefined;
    }
    const recovery = parseThresholdValue(templateId, recoveryThresholdInput);
    if (recovery === undefined || parsedThreshold === undefined) {
      return undefined;
    }
    const isOnRecoverySide =
      comparison === 'gt' ? recovery <= parsedThreshold : recovery >= parsedThreshold;
    return isOnRecoverySide ? recovery : undefined;
  }, [useCustomRecovery, templateId, recoveryThresholdInput, parsedThreshold, comparison]);

  const parsedMinSamples = useMemo(() => {
    const numeric = Number(minSamplesInput);
    return minSamplesInput.trim() !== '' && Number.isInteger(numeric) && numeric >= 1
      ? numeric
      : undefined;
  }, [minSamplesInput]);

  const minSamplesCopy = getMinSamplesCopy(templateId, metric);
  const isMinSamplesInvalid = minSamplesCopy !== null && parsedMinSamples === undefined;
  const isRecoveryInvalid = useCustomRecovery && parsedRecoveryThreshold === undefined;
  const everyMs = durationToMs(every);
  const lookbackMs = durationToMs(lookback);
  const isLookbackTooShort =
    everyMs !== undefined && lookbackMs !== undefined && lookbackMs < everyMs;
  const isInvalid =
    parsedThreshold === undefined || isRecoveryInvalid || isMinSamplesInvalid || isLookbackTooShort;

  const previewInput = useMemo<CreateAlertRuleInput>(() => {
    const environment =
      prefill.environment && prefill.environment !== ENVIRONMENT_ALL_VALUE
        ? prefill.environment
        : undefined;
    const scope = {
      serviceName: prefill.serviceName,
      ...(environment ? { environment } : {}),
      ...(parsedThreshold !== undefined ? { threshold: parsedThreshold } : {}),
    };
    if (templateId === 'release_regression') {
      return { ...scope, templateId, metric: releaseMetric };
    }
    const base = {
      ...scope,
      ...(parsedMinSamples !== undefined ? { minSamples: parsedMinSamples } : {}),
      every,
      lookback,
      ...(groupBy.length > 0 ? { groupBy } : {}),
    };

    switch (templateId) {
      case 'web_vital':
        return {
          ...base,
          templateId: 'web_vital',
          vital,
          ...(prefill.filters ? { filters: prefill.filters } : {}),
        };
      case 'js_error_rate':
        return {
          ...base,
          templateId: 'js_error_rate',
          ...(prefill.filters ? { filters: prefill.filters } : {}),
        };
      case 'error_group_spike':
        return {
          ...base,
          templateId: 'error_group_spike',
          ...(includeErrorGroupScope && prefill.errorType !== undefined
            ? { errorType: prefill.errorType }
            : {}),
          ...(includeErrorGroupScope && errorGroupId !== undefined ? { errorGroupId } : {}),
          ...(prefill.filters ? { filters: prefill.filters } : {}),
        };
      case 'traffic_drop':
        return {
          ...base,
          templateId: 'traffic_drop',
          metric,
          ...(prefill.filters ? { filters: prefill.filters } : {}),
        };
      case 'mobile_crash_free_sessions':
        return {
          ...base,
          templateId: 'mobile_crash_free_sessions',
          ...(prefill.osName ? { osName: prefill.osName } : {}),
          ...(prefill.release ? { release: prefill.release } : {}),
        };
      case 'mobile_freeze_rate':
        return {
          ...base,
          templateId: 'mobile_freeze_rate',
          freezeKind,
          ...(prefill.osName ? { osName: prefill.osName } : {}),
          ...(prefill.release ? { release: prefill.release } : {}),
        };
    }
  }, [
    prefill.release,
    prefill.serviceName,
    prefill.environment,
    prefill.filters,
    prefill.osName,
    prefill.errorType,
    errorGroupId,
    parsedThreshold,
    parsedMinSamples,
    every,
    lookback,
    groupBy,
    templateId,
    vital,
    metric,
    releaseMetric,
    freezeKind,
    includeErrorGroupScope,
  ]);

  const ruleInput = useMemo<CreateAlertRuleInput>(
    () => ({
      ...previewInput,
      ...(name.trim() ? { name: name.trim() } : {}),
      ...(parsedRecoveryThreshold !== undefined
        ? { recoveryThreshold: parsedRecoveryThreshold }
        : {}),
      routingTags: routingTags.length > 0 ? routingTags : [DIGITAL_EXPERIENCE_ALERT_TAG],
    }),
    [previewInput, name, parsedRecoveryThreshold, routingTags]
  );

  const spaceId = useMemo(
    () => getSpaceIdFromPath(http.basePath.get(), http.basePath.serverBasePath).spaceId,
    [http.basePath]
  );
  const generatedRule = useMemo(
    () => buildAlertRuleData(ruleInput, { spaceId, publicBaseUrl: http.basePath.publicBaseUrl }),
    [ruleInput, spaceId, http.basePath.publicBaseUrl]
  );
  const generatedQuery = useMemo(() => getBreachEsqlQuery(generatedRule.query), [generatedRule]);

  const preview = useAlertRulePreview(
    isReleaseRegression && parsedThreshold === undefined ? null : previewInput,
    `${templateId}:${vital}:${metric}:${releaseMetric}:${freezeKind}`
  );

  const handleSubmit = async () => {
    if (isInvalid) {
      return;
    }
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const created = await apiClient.fetch('POST /internal/digital_experience/alerts', {
        params: { body: ruleInput },
      });
      notifications.toasts.addSuccess({
        title: i18n.translate('xpack.digitalExperience.alerts.create.successTitle', {
          defaultMessage: 'Alert rule created',
        }),
        text: i18n.translate('xpack.digitalExperience.alerts.create.successText', {
          defaultMessage: '"{name}" is now active on Universal Alerting.',
          values: { name: created.name },
        }),
      });
      onCreated();
    } catch (error: unknown) {
      setSubmitError(
        error instanceof Error
          ? error.message
          : i18n.translate('xpack.digitalExperience.alerts.create.errorFallback', {
              defaultMessage: 'Could not create the alert rule.',
            })
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const filterPills = useMemo(
    () => (isReleaseRegression ? [] : summarizeFilters(prefill.filters)),
    [isReleaseRegression, prefill.filters]
  );
  const environmentLabel = previewInput.environment
    ? getEnvironmentLabel(previewInput.environment)
    : '';
  const unitLabel = getThresholdUnitLabel({ templateId, vital, metric });
  const comparisonLabel =
    comparison === 'gte'
      ? i18n.translate('xpack.digitalExperience.alerts.comparison.increaseLabel', {
          defaultMessage: 'Alert when the increase is at least',
        })
      : comparison === 'gt'
        ? i18n.translate('xpack.digitalExperience.alerts.comparison.above', {
            defaultMessage: 'Alert when above',
          })
        : i18n.translate('xpack.digitalExperience.alerts.comparison.below', {
            defaultMessage: 'Alert when below',
          });

  const groupByIdMap = useMemo<Record<AlertGroupByField, boolean>>(
    () => ({
      page: groupBy.includes('page'),
      version: groupBy.includes('version'),
      environment: groupBy.includes('environment'),
    }),
    [groupBy]
  );

  const worstRow = useMemo(() => {
    let worst: AlertPreviewRow | undefined;
    for (const row of preview.preview?.rows ?? []) {
      if (row.value === null) {
        continue;
      }
      if (
        worst === undefined ||
        worst.value === null ||
        (comparison === 'lt' ? row.value < worst.value : row.value > worst.value)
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
      const group =
        templateId === 'release_regression'
          ? formatReleaseGroup(worstRow.groupValues)
          : Object.values(worstRow.groupValues).join(', ');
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
      templateChoices.map((id) => ({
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
    [templateChoices]
  );

  const discoverTimeRange = useMemo(() => ({ from: `now-${lookback}`, to: 'now' }), [lookback]);
  const discoverHref = useDiscoverHref(generatedQuery, discoverTimeRange);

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
              options={ALERT_WEB_VITALS.map((item) => ({
                value: item,
                text: item.toUpperCase(),
              }))}
              onChange={(event) => handleVitalChange(event.target.value as AlertWebVital)}
            />
          </EuiFormRow>
        );
      case 'release_regression':
        return (
          <EuiFormRow
            label={i18n.translate(
              'xpack.digitalExperience.alerts.createFlyout.regressionMetricLabel',
              {
                defaultMessage: 'Regression metric',
              }
            )}
            fullWidth
          >
            <EuiSelect
              fullWidth
              data-test-subj="digitalExperienceAlertRegressionMetricSelect"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SELECT_REGRESSION_METRIC,
                element: DIGITAL_EXPERIENCE_EBT_ELEMENTS.RELEASE_REGRESSION_METRIC,
              })}
              value={releaseMetric}
              options={RELEASE_REGRESSION_METRICS.map((item) => ({
                value: item,
                text:
                  item === 'js_error_rate'
                    ? i18n.translate(
                        'xpack.digitalExperience.alerts.createFlyout.regressionJsErrorsLabel',
                        {
                          defaultMessage: 'JS errors per page load',
                        }
                      )
                    : i18n.translate(
                        'xpack.digitalExperience.alerts.createFlyout.regressionVitalLabel',
                        {
                          defaultMessage: 'p75 {vital}',
                          values: { vital: item.toUpperCase() },
                        }
                      ),
              }))}
              onChange={(event) => setReleaseMetric(event.target.value as ReleaseRegressionMetric)}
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
              onChange={(event) => setMetric(event.target.value as TrafficDropMetric)}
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
              onChange={(event) => handleFreezeKindChange(event.target.value as MobileFreezeKind)}
            />
          </EuiFormRow>
        );
      default:
        return null;
    }
  })();

  const recoveryError =
    comparison === 'gt'
      ? i18n.translate('xpack.digitalExperience.alerts.recovery.mustBeAtOrBelow', {
          defaultMessage: 'Enter a value at or below the alert threshold.',
        })
      : i18n.translate('xpack.digitalExperience.alerts.recovery.mustBeAtOrAbove', {
          defaultMessage: 'Enter a value at or above the alert threshold.',
        });

  if (isHandedOff && alertingVTwo) {
    return (
      <alertingVTwo.CreateRuleOptionsFlyout initialQuery={generatedQuery} onClose={onCreated} />
    );
  }

  return (
    <EuiFlyout
      onClose={onClose}
      ownFocus
      size="m"
      aria-labelledby={flyoutTitleId}
      data-test-subj="digitalExperienceCreateAlertFlyout"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="m">
          <h2 id={flyoutTitleId}>
            {i18n.translate('xpack.digitalExperience.alerts.createFlyout.title', {
              defaultMessage: 'Create alert rule',
            })}
          </h2>
        </EuiTitle>
        <EuiSpacer size="xs" />
        <EuiFlexGroup gutterSize="xs" wrap responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiBadge color="primary">{prefill.serviceName}</EuiBadge>
          </EuiFlexItem>
          {environmentLabel && (
            <EuiFlexItem grow={false}>
              <EuiBadge color="hollow">
                <FormattedMessage
                  id="xpack.digitalExperience.alerts.createFlyout.environmentLabel"
                  defaultMessage="env: {environment}"
                  values={{ environment: environmentLabel }}
                />
              </EuiBadge>
            </EuiFlexItem>
          )}
          {isMobile && prefill.osName && (
            <EuiFlexItem grow={false}>
              <EuiBadge color="hollow">os: {prefill.osName}</EuiBadge>
            </EuiFlexItem>
          )}
          {isMobile && prefill.release && (
            <EuiFlexItem grow={false}>
              <EuiBadge color="hollow">release: {prefill.release}</EuiBadge>
            </EuiFlexItem>
          )}
          {filterPills.map((pill) => (
            <EuiFlexItem key={pill} grow={false}>
              <EuiBadge color="hollow">{pill}</EuiBadge>
            </EuiFlexItem>
          ))}
        </EuiFlexGroup>
      </EuiFlyoutHeader>

      <EuiFlyoutBody>
        {submitError && (
          <>
            <EuiCallOut
              announceOnMount
              title={i18n.translate('xpack.digitalExperience.alerts.createFlyout.errorTitle', {
                defaultMessage: 'Could not create alert rule',
              })}
              color="danger"
              iconType="alert"
            >
              <p>{submitError}</p>
            </EuiCallOut>
            <EuiSpacer size="m" />
          </>
        )}

        {isReleaseRegression ? (
          <>
            <EuiText size="s">
              <p>
                <FormattedMessage
                  id="xpack.digitalExperience.alerts.createFlyout.releaseScopeDescription"
                  defaultMessage="This rule follows new releases {scope, select, single {only in {environment}} other {in each environment separately}}. It ignores the selected version, other view filters and the KQL query."
                  values={{
                    scope: environmentLabel ? 'single' : 'all',
                    environment: environmentLabel,
                  }}
                />
              </p>
            </EuiText>
            <EuiSpacer size="m" />
          </>
        ) : prefill.hasUnsupportedFilters ? (
          <>
            <KbnWarningCallout
              size="s"
              title={i18n.translate(
                'xpack.digitalExperience.alerts.createFlyout.filtersIgnoredTitle',
                {
                  defaultMessage: 'Some filters of this view are not applied to this alert',
                }
              )}
              text={
                isMobile
                  ? i18n.translate(
                      'xpack.digitalExperience.alerts.createFlyout.mobileFiltersIgnoredBody',
                      {
                        defaultMessage:
                          'Alert rules can only apply a single OS and release of this view, so the rule monitors {serviceName} with only the filters shown above.',
                        values: { serviceName: prefill.serviceName },
                      }
                    )
                  : i18n.translate(
                      'xpack.digitalExperience.alerts.createFlyout.filtersIgnoredBody',
                      {
                        defaultMessage:
                          'Alert rules can only apply the browser, OS and country of this view, so the rule monitors {serviceName} with only the filters shown above.',
                        values: { serviceName: prefill.serviceName },
                      }
                    )
              }
              data-test-subj="digitalExperienceAlertFiltersIgnored"
            />
            <EuiSpacer size="m" />
          </>
        ) : (
          kuery && (
            <>
              <KbnWarningCallout
                size="s"
                title={i18n.translate(
                  'xpack.digitalExperience.alerts.createFlyout.kueryIgnoredTitle',
                  {
                    defaultMessage: 'The search query is not applied to this alert',
                  }
                )}
                text={i18n.translate(
                  'xpack.digitalExperience.alerts.createFlyout.kueryIgnoredBody',
                  {
                    defaultMessage:
                      'Alert rules can’t use the KQL search of this view, so the rule monitors {serviceName} with only the filters shown above.',
                    values: { serviceName: prefill.serviceName },
                  }
                )}
                data-test-subj="digitalExperienceAlertKueryIgnored"
              />
              <EuiSpacer size="m" />
            </>
          )
        )}

        <EuiForm component="div">
          <AlertFormSection
            title={i18n.translate('xpack.digitalExperience.alerts.createFlyout.conditionSection', {
              defaultMessage: 'Condition',
            })}
          >
            <EuiFlexGroup gutterSize="m">
              <EuiFlexItem grow={2}>
                <EuiFormRow
                  label={i18n.translate(
                    'xpack.digitalExperience.alerts.createFlyout.templateLabel',
                    { defaultMessage: 'Template' }
                  )}
                  fullWidth
                >
                  <EuiSuperSelect
                    fullWidth
                    data-test-subj="digitalExperienceAlertTemplateSelect"
                    valueOfSelected={templateId}
                    options={templateOptions}
                    onChange={handleTemplateChange}
                  />
                </EuiFormRow>
              </EuiFlexItem>
              {templateSubSelect && <EuiFlexItem grow={1}>{templateSubSelect}</EuiFlexItem>}
            </EuiFlexGroup>

            {templateId === 'error_group_spike' &&
              (prefill.errorType !== undefined || errorGroupId !== undefined) && (
                <EuiFormRow
                  label={i18n.translate(
                    'xpack.digitalExperience.alerts.createFlyout.errorScopeLabel',
                    { defaultMessage: 'Error group scope' }
                  )}
                  fullWidth
                >
                  <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
                    <EuiFlexItem grow={false}>
                      <EuiBadge color={includeErrorGroupScope ? 'primary' : 'hollow'}>
                        {prefill.errorType ||
                          i18n.translate(
                            'xpack.digitalExperience.alerts.createFlyout.unknownError',
                            { defaultMessage: 'Unknown error type' }
                          )}
                      </EuiBadge>
                    </EuiFlexItem>
                    <EuiFlexItem grow={false}>
                      <EuiButtonEmpty
                        data-test-subj="digitalExperienceAlertErrorScopeToggle"
                        size="xs"
                        onClick={() => setIncludeErrorGroupScope((current) => !current)}
                      >
                        {includeErrorGroupScope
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
                  label={comparisonLabel}
                  helpText={thresholdHelp}
                  isInvalid={parsedThreshold === undefined}
                  error={
                    parsedThreshold !== undefined
                      ? undefined
                      : isReleaseRegression
                        ? i18n.translate(
                            'xpack.digitalExperience.alerts.createFlyout.regressionThresholdErrorMessage',
                            {
                              defaultMessage: 'Enter an increase greater than 0%.',
                            }
                          )
                        : i18n.translate(
                            'xpack.digitalExperience.alerts.createFlyout.thresholdInvalid',
                            { defaultMessage: 'Enter a valid non-negative threshold.' }
                          )
                  }
                  fullWidth
                >
                  <EuiFieldNumber
                    isInvalid={parsedThreshold === undefined}
                    fullWidth
                    data-test-subj="digitalExperienceAlertThresholdInput"
                    value={thresholdInput}
                    min={0}
                    max={hasMaxPercentCeiling(templateId) ? 100 : undefined}
                    step="any"
                    append={unitLabel}
                    onChange={(event) => setThresholdInput(event.target.value)}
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
                    isInvalid={isMinSamplesInvalid}
                    error={
                      isMinSamplesInvalid
                        ? i18n.translate(
                            'xpack.digitalExperience.alerts.createFlyout.minSamplesInvalid',
                            { defaultMessage: 'Enter a whole number of at least 1.' }
                          )
                        : undefined
                    }
                    fullWidth
                  >
                    <EuiFieldNumber
                      isInvalid={isMinSamplesInvalid}
                      fullWidth
                      data-test-subj="digitalExperienceAlertMinSamplesInput"
                      value={minSamplesInput}
                      min={1}
                      step={1}
                      onChange={(event) => setMinSamplesInput(event.target.value)}
                    />
                  </EuiFormRow>
                )}
              </EuiFlexItem>
            </EuiFlexGroup>

            {!isReleaseRegression && (
              <>
                <EuiSpacer size="m" />
                <EuiSwitch
                  label={i18n.translate(
                    'xpack.digitalExperience.alerts.createFlyout.customRecoveryToggle',
                    { defaultMessage: 'Custom recovery threshold' }
                  )}
                  checked={useCustomRecovery}
                  onChange={(event) => {
                    const enabled = event.target.checked;
                    setUseCustomRecovery(enabled);
                    if (enabled && recoveryThresholdInput === '') {
                      setRecoveryThresholdInput(thresholdInput);
                    }
                  }}
                  data-test-subj="digitalExperienceAlertCustomRecoveryToggle"
                />
              </>
            )}

            {useCustomRecovery && (
              <>
                <EuiSpacer size="s" />
                <EuiFormRow
                  label={
                    comparison === 'gt'
                      ? i18n.translate('xpack.digitalExperience.alerts.recovery.atOrBelowLabel', {
                          defaultMessage: 'Recover when at or below',
                        })
                      : i18n.translate('xpack.digitalExperience.alerts.recovery.atOrAboveLabel', {
                          defaultMessage: 'Recover when at or above',
                        })
                  }
                  helpText={i18n.translate('xpack.digitalExperience.alerts.recovery.help', {
                    defaultMessage: 'The alert threshold is {threshold} {unit}.',
                    values: { threshold: thresholdInput, unit: unitLabel },
                  })}
                  isInvalid={isRecoveryInvalid}
                  error={isRecoveryInvalid ? recoveryError : undefined}
                  fullWidth
                >
                  <EuiFieldNumber
                    isInvalid={isRecoveryInvalid}
                    fullWidth
                    data-test-subj="digitalExperienceAlertRecoveryThresholdInput"
                    value={recoveryThresholdInput}
                    min={0}
                    max={hasMaxPercentCeiling(templateId) ? 100 : undefined}
                    step="any"
                    append={unitLabel}
                    onChange={(event) => setRecoveryThresholdInput(event.target.value)}
                  />
                </EuiFormRow>
              </>
            )}
          </AlertFormSection>

          <EuiSpacer size="l" />

          {isReleaseRegression ? (
            <EuiText size="s">
              <p>
                <FormattedMessage
                  id="xpack.digitalExperience.alerts.createFlyout.releaseScheduleDescription"
                  defaultMessage="Every 15 minutes, the rule compares the newest release with its immediate predecessor. It uses 31 days of history to order releases by when they first appeared."
                />
              </p>
              <p>
                <FormattedMessage
                  id="xpack.digitalExperience.alerts.createFlyout.releaseEligibilityDescription"
                  defaultMessage="The newest release must first appear in the last 24 hours. During that time, each release needs at least {minSamples} sessions and a measured value. The previous value must be greater than zero."
                  values={{ minSamples: parsedMinSamples }}
                />
              </p>
            </EuiText>
          ) : (
            <>
              <AlertFormSection
                title={i18n.translate(
                  'xpack.digitalExperience.alerts.createFlyout.scheduleSection',
                  {
                    defaultMessage: 'Schedule',
                  }
                )}
              >
                <EuiFlexGroup gutterSize="m">
                  <EuiFlexItem>
                    <EuiFormRow
                      label={i18n.translate(
                        'xpack.digitalExperience.alerts.createFlyout.everyLabel',
                        {
                          defaultMessage: 'Check every',
                        }
                      )}
                      fullWidth
                    >
                      <EuiSelect
                        fullWidth
                        data-test-subj="digitalExperienceAlertEverySelect"
                        value={every}
                        options={[...ALERT_EVERY_OPTIONS]}
                        onChange={(event) => setEvery(event.target.value)}
                      />
                    </EuiFormRow>
                  </EuiFlexItem>
                  <EuiFlexItem>
                    <EuiFormRow
                      label={i18n.translate(
                        'xpack.digitalExperience.alerts.createFlyout.lookbackLabel',
                        { defaultMessage: 'Lookback window' }
                      )}
                      isInvalid={isLookbackTooShort}
                      error={
                        isLookbackTooShort
                          ? i18n.translate(
                              'xpack.digitalExperience.alerts.createFlyout.lookbackTooShort',
                              {
                                defaultMessage:
                                  'Must be at least as long as the check interval, or some events are never evaluated.',
                              }
                            )
                          : undefined
                      }
                      fullWidth
                    >
                      <EuiSelect
                        fullWidth
                        isInvalid={isLookbackTooShort}
                        data-test-subj="digitalExperienceAlertLookbackSelect"
                        value={lookback}
                        options={[...ALERT_LOOKBACK_OPTIONS]}
                        onChange={(event) => {
                          if (isAlertLookback(event.target.value)) setLookback(event.target.value);
                        }}
                      />
                    </EuiFormRow>
                  </EuiFlexItem>
                </EuiFlexGroup>
              </AlertFormSection>

              <EuiSpacer size="l" />

              <AlertFormSection
                title={i18n.translate(
                  'xpack.digitalExperience.alerts.createFlyout.groupingSection',
                  {
                    defaultMessage: 'Grouping',
                  }
                )}
              >
                <EuiFormRow
                  helpText={i18n.translate(
                    'xpack.digitalExperience.alerts.createFlyout.groupByHelp',
                    {
                      defaultMessage:
                        'Alerts are always grouped by application. Select dimensions to get a separate alert per value.',
                    }
                  )}
                  fullWidth
                >
                  <EuiButtonGroup
                    type="multi"
                    legend={i18n.translate(
                      'xpack.digitalExperience.alerts.createFlyout.groupByLabel',
                      {
                        defaultMessage: 'Group alerts by',
                      }
                    )}
                    options={ALERT_GROUP_BY_FIELDS.map((field) => ({
                      id: field,
                      label: getGroupByLabel(field, isMobile),
                      'data-test-subj': `digitalExperienceAlertGroupBy-${field}`,
                    }))}
                    idToSelectedMap={groupByIdMap}
                    onChange={(id) => {
                      const field = id as AlertGroupByField;
                      setGroupBy((current) =>
                        current.includes(field)
                          ? current.filter((item) => item !== field)
                          : [...current, field]
                      );
                    }}
                  />
                </EuiFormRow>
              </AlertFormSection>
            </>
          )}

          <EuiSpacer size="l" />

          <AlertFormSection
            title={i18n.translate('xpack.digitalExperience.alerts.createFlyout.detailsSection', {
              defaultMessage: 'Details',
            })}
          >
            <EuiFormRow
              label={i18n.translate('xpack.digitalExperience.alerts.createFlyout.nameLabel', {
                defaultMessage: 'Rule name',
              })}
              fullWidth
            >
              <EuiFieldText
                fullWidth
                data-test-subj="digitalExperienceAlertNameInput"
                placeholder={generatedRule.metadata.name}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </EuiFormRow>
            <RoutingTagsField routingTags={routingTags} onChange={setRoutingTags} />
          </AlertFormSection>
        </EuiForm>

        <EuiSpacer size="l" />

        <AlertRulePreviewPanel
          {...preview}
          templateId={templateId}
          vital={vital}
          minSamples={parsedMinSamples}
          lookback={lookback}
          footer={
            <EuiAccordion
              id={queryAccordionId}
              data-test-subj="digitalExperienceAlertQueryAccordion"
              buttonContent={i18n.translate(
                'xpack.digitalExperience.alerts.createFlyout.queryTitle',
                { defaultMessage: 'Generated ES|QL query' }
              )}
              extraAction={
                discoverHref ? (
                  <EuiButtonEmpty
                    size="xs"
                    iconType="discoverApp"
                    href={discoverHref}
                    target="_blank"
                    data-test-subj="digitalExperienceAlertQueryOpenInDiscover"
                  >
                    {i18n.translate('xpack.digitalExperience.alerts.createFlyout.openInDiscover', {
                      defaultMessage: 'Open in Discover',
                    })}
                  </EuiButtonEmpty>
                ) : undefined
              }
            >
              <EuiSpacer size="s" />
              <EuiCodeBlock
                language="esql"
                fontSize="s"
                paddingSize="s"
                isCopyable
                overflowHeight={320}
                data-test-subj="digitalExperienceAlertGeneratedQuery"
              >
                {generatedQuery}
              </EuiCodeBlock>
            </EuiAccordion>
          }
        />
      </EuiFlyoutBody>

      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="spaceBetween" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              data-test-subj="digitalExperienceCreateAlertFlyoutCancelButton"
              iconType="cross"
              onClick={onClose}
              flush="left"
            >
              {i18n.translate('xpack.digitalExperience.alerts.createFlyout.cancel', {
                defaultMessage: 'Cancel',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
              {alertingVTwo && !isReleaseRegression && (
                <EuiFlexItem grow={false}>
                  <EuiToolTip
                    content={i18n.translate(
                      'xpack.digitalExperience.alerts.createFlyout.editAsEsqlTooltip',
                      {
                        defaultMessage:
                          'Continue in the Universal Alerting rule form with this query for no-data, signal rules, and other advanced settings.',
                      }
                    )}
                  >
                    <EuiButtonEmpty
                      iconType="code"
                      onClick={() => setIsHandedOff(true)}
                      data-test-subj="digitalExperienceAlertEditAsEsql"
                    >
                      {i18n.translate('xpack.digitalExperience.alerts.createFlyout.editAsEsql', {
                        defaultMessage: 'Edit as ES|QL rule',
                      })}
                    </EuiButtonEmpty>
                  </EuiToolTip>
                </EuiFlexItem>
              )}
              <EuiFlexItem grow={false}>
                <EuiButton
                  fill
                  isLoading={isSubmitting}
                  isDisabled={isInvalid}
                  onClick={handleSubmit}
                  data-test-subj="digitalExperienceAlertCreateSubmit"
                >
                  {i18n.translate('xpack.digitalExperience.alerts.createFlyout.submit', {
                    defaultMessage: 'Create alert rule',
                  })}
                </EuiButton>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </EuiFlyout>
  );
}
