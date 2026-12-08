/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  EuiAccordion,
  EuiBadge,
  EuiBasicTable,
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
  EuiHealth,
  EuiIconTip,
  EuiPanel,
  EuiSelect,
  EuiSpacer,
  EuiSuperSelect,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { getBreachEsqlQuery } from '@kbn/alerting-v2-schemas';
import { ENVIRONMENT_ALL_VALUE } from '@kbn/apm-types';
import { getSpaceIdFromPath } from '@kbn/core-spaces-common';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';
import {
  buildAlertRuleData,
  getAlertTemplateComparison,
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
  TRAFFIC_DROP_METRICS,
  isAlertLookback,
  type AlertGroupByField,
  type AlertLookback,
  type AlertPreviewRow,
  type AlertRulePreviewResponse,
  type AlertTemplateId,
  type AlertWebVital,
  type CreateAlertRuleInput,
  type MobileFreezeKind,
  type TrafficDropMetric,
} from '../../../common/types/alerts';
import { useApiClient } from '../../hooks/use_api_client';
import { useDiscoverHref } from '../../hooks/use_discover_href';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { useOverviewKuery } from '../../hooks/use_overview_search';
import {
  ALERT_EVERY_OPTIONS,
  ALERT_LOOKBACK_OPTIONS,
  ALERT_TEMPLATE_DESCRIPTIONS,
  ALERT_TEMPLATE_LABELS,
  MOBILE_ALERT_TEMPLATES,
  WEB_ALERT_TEMPLATES,
  displayNumberToThreshold,
  durationToMs,
  formatAlertValue,
  getFreezeKindLabel,
  getGroupByLabel,
  getMinSamplesCopy,
  getThresholdUnitLabel,
  isPercentageTemplate,
  thresholdToDisplayNumber,
} from './alert_template_meta';
import type { CreateAlertPrefill } from './create_alert_context';
import { RoutingTagsField } from './routing_tags_field';

const PREVIEW_DEBOUNCE_MS = 350;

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
  const { kuery } = useOverviewKuery();
  const [isHandedOff, setIsHandedOff] = useState<boolean>(false);
  const flyoutTitleId = useGeneratedHtmlId({ prefix: 'digitalExperienceCreateAlertTitle' });

  const isMobile =
    prefill.isMobile ??
    (prefill.templateId !== undefined && isMobileAlertTemplate(prefill.templateId));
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
  const [vital, setVital] = useState<AlertWebVital>(initialVital);
  const [metric, setMetric] = useState<TrafficDropMetric>(initialMetric);
  const [freezeKind, setFreezeKind] = useState<MobileFreezeKind>(initialFreezeKind);
  const [thresholdInput, setThresholdInput] = useState<string>(
    String(
      thresholdToDisplayNumber(initialTemplate, prefill.threshold ?? initialDefaults.threshold)
    )
  );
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
    prefill.errorType !== undefined || prefill.errorStacktrace !== undefined
  );

  const [lastPreview, setLastPreview] = useState<{
    measure: string;
    response: AlertRulePreviewResponse;
  } | null>(null);
  // Kept across grouping and threshold changes, but not shown for another measure, whose values
  // the current formatter would misread (e.g. a session count as a rate).
  const measure = `${templateId}:${vital}:${metric}:${freezeKind}`;
  const preview = lastPreview?.measure === measure ? lastPreview.response : null;
  const [isPreviewLoading, setIsPreviewLoading] = useState<boolean>(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewTick, setPreviewTick] = useState<number>(0);

  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const applyTemplateDefaults = useCallback(
    (
      nextTemplate: AlertTemplateId,
      options?: { vital?: AlertWebVital; freezeKind?: MobileFreezeKind }
    ) => {
      const defaults = getAlertTemplateDefaults(nextTemplate, options);
      setThresholdInput(String(thresholdToDisplayNumber(nextTemplate, defaults.threshold)));
      setMinSamplesInput(String(defaults.minSamples));
      setEvery(defaults.every);
      setLookback(defaults.lookback);
    },
    []
  );

  const handleTemplateChange = (nextTemplate: AlertTemplateId) => {
    setTemplateId(nextTemplate);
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

  const parsedThreshold = useMemo(() => {
    const numeric = Number(thresholdInput);
    if (!Number.isFinite(numeric) || numeric < 0) {
      return undefined;
    }
    const converted = displayNumberToThreshold(templateId, numeric);
    if (isPercentageTemplate(templateId) && converted > 1) {
      return undefined;
    }
    return converted;
  }, [templateId, thresholdInput]);

  const parsedMinSamples = useMemo(() => {
    const numeric = Number(minSamplesInput);
    return Number.isInteger(numeric) && numeric >= 1 ? numeric : undefined;
  }, [minSamplesInput]);

  const minSamplesCopy = getMinSamplesCopy(templateId, metric);
  const isMinSamplesInvalid = minSamplesCopy !== null && parsedMinSamples === undefined;
  const everyMs = durationToMs(every);
  const lookbackMs = durationToMs(lookback);
  const isLookbackTooShort =
    everyMs !== undefined && lookbackMs !== undefined && lookbackMs < everyMs;
  const isInvalid = parsedThreshold === undefined || isMinSamplesInvalid || isLookbackTooShort;

  const ruleInput = useMemo<CreateAlertRuleInput>(() => {
    const environment =
      prefill.environment && prefill.environment !== ENVIRONMENT_ALL_VALUE
        ? prefill.environment
        : undefined;
    const base = {
      serviceName: prefill.serviceName,
      ...(environment ? { environment } : {}),
      ...(name.trim() ? { name: name.trim() } : {}),
      ...(parsedThreshold !== undefined ? { threshold: parsedThreshold } : {}),
      ...(parsedMinSamples !== undefined ? { minSamples: parsedMinSamples } : {}),
      every,
      lookback,
      ...(groupBy.length > 0 ? { groupBy } : {}),
      routingTags: routingTags.length > 0 ? routingTags : [DIGITAL_EXPERIENCE_ALERT_TAG],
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
          ...(includeErrorGroupScope && prefill.errorStacktrace !== undefined
            ? { errorStacktrace: prefill.errorStacktrace }
            : {}),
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
    prefill.errorStacktrace,
    name,
    parsedThreshold,
    parsedMinSamples,
    every,
    lookback,
    groupBy,
    routingTags,
    templateId,
    vital,
    metric,
    freezeKind,
    includeErrorGroupScope,
  ]);

  const spaceId = useMemo(
    () => getSpaceIdFromPath(http.basePath.get(), http.basePath.serverBasePath).spaceId,
    [http.basePath]
  );
  const generatedRule = useMemo(
    () => buildAlertRuleData(ruleInput, { spaceId, publicBaseUrl: http.basePath.publicBaseUrl }),
    [ruleInput, spaceId, http.basePath.publicBaseUrl]
  );
  const generatedQuery = useMemo(() => getBreachEsqlQuery(generatedRule.query), [generatedRule]);

  useEffect(() => {
    const controller = new AbortController();
    // Loading through the debounce too, so a new measure shows as evaluating rather than empty.
    setIsPreviewLoading(true);
    const timer = window.setTimeout(() => {
      apiClient
        .fetch('POST /internal/digital_experience/alerts/preview', {
          params: { body: ruleInput },
          signal: controller.signal,
        })
        .then((response) => {
          if (!controller.signal.aborted) {
            setLastPreview({ measure, response });
            setPreviewError(null);
          }
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted) {
            setPreviewError(
              error instanceof Error
                ? error.message
                : i18n.translate('xpack.digitalExperience.alerts.preview.errorFallback', {
                    defaultMessage: 'Could not preview recent values.',
                  })
            );
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setIsPreviewLoading(false);
          }
        });
    }, PREVIEW_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [apiClient, ruleInput, measure, previewTick]);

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

  const filterPills = useMemo(() => summarizeFilters(prefill.filters), [prefill.filters]);
  const comparison = getAlertTemplateComparison(templateId);
  const unitLabel = getThresholdUnitLabel({ templateId, vital, metric });
  const comparisonLabel =
    comparison === 'gt'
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

  const previewColumns = useMemo<Array<EuiBasicTableColumn<AlertPreviewRow>>>(
    () => [
      {
        name: i18n.translate('xpack.digitalExperience.alerts.preview.groupColumn', {
          defaultMessage: 'Group',
        }),
        render: (row: AlertPreviewRow) => {
          const entries = Object.entries(row.groupValues);
          if (entries.length === 0) {
            return <span>{row.application}</span>;
          }
          return (
            <EuiFlexGroup gutterSize="xs" wrap responsive={false}>
              {entries.map(([key, value]) => (
                <EuiFlexItem key={key} grow={false}>
                  <EuiBadge color="hollow">
                    {key}: {value}
                  </EuiBadge>
                </EuiFlexItem>
              ))}
            </EuiFlexGroup>
          );
        },
      },
      {
        name: i18n.translate('xpack.digitalExperience.alerts.preview.valueColumn', {
          defaultMessage: 'Recent value',
        }),
        align: 'right',
        render: (row: AlertPreviewRow) =>
          formatAlertValue({
            templateId,
            value: row.value,
            vital: templateId === 'web_vital' ? vital : undefined,
          }),
      },
      {
        name: i18n.translate('xpack.digitalExperience.alerts.preview.samplesColumn', {
          defaultMessage: 'Samples',
        }),
        align: 'right',
        render: (row: AlertPreviewRow) => row.samples.toLocaleString(),
      },
      {
        name: i18n.translate('xpack.digitalExperience.alerts.preview.statusColumn', {
          defaultMessage: 'Status',
        }),
        align: 'right',
        render: (row: AlertPreviewRow) => {
          if (row.breaching) {
            return (
              <EuiHealth color="danger" data-test-subj="digitalExperienceAlertPreviewBreaching">
                {i18n.translate('xpack.digitalExperience.alerts.preview.breaching', {
                  defaultMessage: 'Breaching',
                })}
              </EuiHealth>
            );
          }
          const minRequired = preview?.minSamples ?? parsedMinSamples ?? 1;
          if (templateId !== 'error_group_spike' && row.samples < minRequired) {
            return (
              <EuiHealth color="subdued">
                {i18n.translate('xpack.digitalExperience.alerts.preview.lowSamples', {
                  defaultMessage: 'Below min samples',
                })}
              </EuiHealth>
            );
          }
          return (
            <EuiHealth color="success">
              {i18n.translate('xpack.digitalExperience.alerts.preview.ok', {
                defaultMessage: 'OK',
              })}
            </EuiHealth>
          );
        },
      },
    ],
    [templateId, vital, preview?.minSamples, parsedMinSamples]
  );

  const breachingCount = preview?.rows.filter((row) => row.breaching).length ?? 0;

  const worstRow = useMemo(() => {
    let worst: AlertPreviewRow | undefined;
    for (const row of preview?.rows ?? []) {
      if (row.value === null) {
        continue;
      }
      if (
        worst === undefined ||
        worst.value === null ||
        (comparison === 'gt' ? row.value > worst.value : row.value < worst.value)
      ) {
        worst = row;
      }
    }
    return worst;
  }, [preview, comparison]);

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
  const queryAccordionId = useGeneratedHtmlId({ prefix: 'digitalExperienceAlertQuery' });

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

  const previewPanel = (
    <EuiPanel hasBorder paddingSize="m" data-test-subj="digitalExperienceAlertPreviewPanel">
      <EuiFlexGroup alignItems="center" justifyContent="spaceBetween" responsive={false}>
        <EuiFlexItem>
          <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
            <EuiFlexItem grow={false}>
              <EuiTitle size="xs">
                <h3>
                  {i18n.translate('xpack.digitalExperience.alerts.preview.title', {
                    defaultMessage: 'Recent values preview',
                  })}
                </h3>
              </EuiTitle>
            </EuiFlexItem>
            {preview && preview.rows.length > 0 && (
              <EuiFlexItem grow={false}>
                <EuiBadge color={breachingCount > 0 ? 'danger' : 'success'}>
                  {i18n.translate('xpack.digitalExperience.alerts.preview.summaryBadge', {
                    defaultMessage: '{breaching} of {total} breaching (last {lookback})',
                    values: {
                      breaching: breachingCount,
                      total: preview.rows.length,
                      lookback: preview.lookback,
                    },
                  })}
                </EuiBadge>
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            size="xs"
            iconType="refresh"
            isLoading={isPreviewLoading}
            onClick={() => setPreviewTick((tick) => tick + 1)}
            data-test-subj="digitalExperienceAlertPreviewRefresh"
          >
            {i18n.translate('xpack.digitalExperience.alerts.preview.refresh', {
              defaultMessage: 'Refresh',
            })}
          </EuiButtonEmpty>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      {previewError ? (
        <EuiCallOut announceOnMount color="warning" iconType="alert" size="s">
          <p>{previewError}</p>
        </EuiCallOut>
      ) : preview && preview.rows.length > 0 ? (
        <EuiBasicTable
          tableCaption={i18n.translate('xpack.digitalExperience.alerts.preview.tableCaption', {
            defaultMessage: 'Recent values preview',
          })}
          items={preview.rows}
          columns={previewColumns}
          loading={isPreviewLoading}
          compressed
          tableLayout="auto"
          data-test-subj="digitalExperienceAlertPreviewTable"
        />
      ) : (
        <EuiText size="s" color="subdued">
          <p>
            {isPreviewLoading && !preview
              ? i18n.translate('xpack.digitalExperience.alerts.preview.loading', {
                  defaultMessage: 'Evaluating recent telemetry against the threshold…',
                })
              : i18n.translate('xpack.digitalExperience.alerts.preview.empty', {
                  defaultMessage:
                    'No matching telemetry in the last {lookback}. The rule will start evaluating as soon as events arrive.',
                  values: { lookback },
                })}
          </p>
        </EuiText>
      )}

      <EuiSpacer size="m" />

      <EuiAccordion
        id={queryAccordionId}
        data-test-subj="digitalExperienceAlertQueryAccordion"
        buttonContent={i18n.translate('xpack.digitalExperience.alerts.createFlyout.queryTitle', {
          defaultMessage: 'Generated ES|QL query',
        })}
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
    </EuiPanel>
  );

  if (isHandedOff && alertingVTwo) {
    return (
      <alertingVTwo.CreateRuleOptionsFlyout
        initialQuery={generatedQuery}
        initialRuleType="esql"
        onClose={onClose}
      />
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
          {prefill.environment && prefill.environment !== ENVIRONMENT_ALL_VALUE && (
            <EuiFlexItem grow={false}>
              <EuiBadge color="hollow">env: {prefill.environment}</EuiBadge>
            </EuiFlexItem>
          )}
          {prefill.osName && (
            <EuiFlexItem grow={false}>
              <EuiBadge color="hollow">os: {prefill.osName}</EuiBadge>
            </EuiFlexItem>
          )}
          {prefill.release && (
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

        {prefill.hasUnsupportedFilters ? (
          <>
            <KbnWarningCallout
              size="s"
              title={i18n.translate(
                'xpack.digitalExperience.alerts.createFlyout.filtersIgnoredTitle',
                {
                  defaultMessage: 'Some filters of this view are not applied to this alert',
                }
              )}
              text={i18n.translate(
                'xpack.digitalExperience.alerts.createFlyout.filtersIgnoredBody',
                {
                  defaultMessage:
                    'Alert rules can only apply the browser, OS and country of this view, so the rule monitors {serviceName} with only the filters shown above.',
                  values: { serviceName: prefill.serviceName },
                }
              )}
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

            {templateId === 'error_group_spike' && prefill.errorType !== undefined && (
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
                        i18n.translate('xpack.digitalExperience.alerts.createFlyout.unknownError', {
                          defaultMessage: 'Unknown error type',
                        })}
                    </EuiBadge>
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <EuiButtonEmpty
                      data-test-subj="digitalExperienceCreateAlertFlyoutButton"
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
                    parsedThreshold === undefined
                      ? i18n.translate(
                          'xpack.digitalExperience.alerts.createFlyout.thresholdInvalid',
                          { defaultMessage: 'Enter a valid non-negative threshold.' }
                        )
                      : undefined
                  }
                  fullWidth
                >
                  <EuiFieldNumber
                    isInvalid={parsedThreshold === undefined}
                    fullWidth
                    data-test-subj="digitalExperienceAlertThresholdInput"
                    value={thresholdInput}
                    min={0}
                    max={isPercentageTemplate(templateId) ? 100 : undefined}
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
          </AlertFormSection>

          <EuiSpacer size="l" />

          <AlertFormSection
            title={i18n.translate('xpack.digitalExperience.alerts.createFlyout.scheduleSection', {
              defaultMessage: 'Schedule',
            })}
          >
            <EuiFlexGroup gutterSize="m">
              <EuiFlexItem>
                <EuiFormRow
                  label={i18n.translate('xpack.digitalExperience.alerts.createFlyout.everyLabel', {
                    defaultMessage: 'Check every',
                  })}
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
            title={i18n.translate('xpack.digitalExperience.alerts.createFlyout.groupingSection', {
              defaultMessage: 'Grouping',
            })}
          >
            <EuiFormRow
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
                  setGroupBy((current) =>
                    current.includes(field)
                      ? current.filter((item) => item !== field)
                      : [...current, field]
                  );
                }}
              />
            </EuiFormRow>
          </AlertFormSection>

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

        {previewPanel}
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
              {alertingVTwo && (
                <EuiFlexItem grow={false}>
                  <EuiToolTip
                    content={i18n.translate(
                      'xpack.digitalExperience.alerts.createFlyout.editAsEsqlTooltip',
                      {
                        defaultMessage:
                          'Continue in the Universal Alerting rule form with this query, for recovery, no-data, and other advanced settings. Rules created there are not listed on the Alerts tab.',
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
