/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiIconTip,
  EuiLoadingSpinner,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { getEnvironmentLabel } from '@kbn/apm-types';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { useAbortableAsync } from '@kbn/react-hooks';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import {
  DIGITAL_EXPERIENCE_ALERT_TAG,
  type AlertHistoryResponse,
  type AlertHistorySignal,
  type AlertRuleSummary,
} from '../../../common/types/alerts';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS } from '../../ebt_constants';
import { useApiClient } from '../../hooks/use_api_client';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import {
  getRuleCoverage,
  getRecommendations,
  previewEpisodes,
  type RecommendationScope,
} from './alert_recommendations';
import { displayNumberToThreshold, thresholdToDisplayNumber } from './alert_template_meta';
import { RecommendationFlyout, useRecommendationSaving } from './recommendation_flyout';
import { RecommendationTable, signalLabels, type RecommendationRow } from './recommendation_table';
import { RoutingTagsField } from './routing_tags_field';
import { DisabledRules } from './rule_reviews';

interface Props extends RecommendationScope {
  existingRules?: AlertRuleSummary[];
  onCreated: (created: AlertRuleSummary[]) => void;
  onViewRules?: () => void;
}

const viewRulesLabel = i18n.translate('xpack.digitalExperience.recommendations.viewRulesButton', {
  defaultMessage: 'View rules',
});
const viewRulesEbt = {
  action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_ALL,
  element: 'digital_experience_recommended_alerts_view_rules',
} as const;

export function IncompleteRuleList() {
  return (
    <KbnWarningCallout
      size="s"
      title={i18n.translate('xpack.digitalExperience.recommendations.incompleteRuleListTitle', {
        defaultMessage:
          'The rule list is incomplete. Recommendations are unavailable. Check existing rules in Universal Alerting before creating more.',
      })}
    />
  );
}

export function RecommendedAlerts(props: Props) {
  if (props.existingRules) {
    return <ScopedRecommendations {...props} existingRules={props.existingRules} />;
  }
  return <LoadRecommendations {...props} />;
}

function LoadRecommendations(props: Props) {
  const apiClient = useApiClient();
  const { serviceName } = props;
  const { value, loading, error, refresh } = useAbortableAsync(
    ({ signal }) =>
      apiClient.fetch('GET /internal/digital_experience/alerts', {
        params: { query: { serviceName } },
        signal,
      }),
    [apiClient, serviceName]
  );
  if (loading) return <EuiLoadingSpinner />;
  if (!error && value?.available) {
    if (value.truncated) return <IncompleteRuleList />;
    return <ScopedRecommendations {...props} existingRules={value.rules} />;
  }
  return (
    <KbnDangerCallout
      announceOnMount
      title={i18n.translate('xpack.digitalExperience.recommendations.loadErrorTitle', {
        defaultMessage: 'Could not check existing rules',
      })}
      actionProps={{
        primary: {
          onClick: () => refresh(),
          children: i18n.translate('xpack.digitalExperience.recommendations.retryButton', {
            defaultMessage: 'Try again',
          }),
          ...getEbtProps({
            action: DIGITAL_EXPERIENCE_EBT_ACTIONS.RETRY_LOAD,
            element: 'digital_experience_recommendations_retry',
          }),
        },
      }}
    />
  );
}

function ScopedRecommendations({
  serviceName,
  environment,
  isMobile,
  platforms,
  existingRules,
  onCreated,
  onViewRules,
}: Props & { existingRules: AlertRuleSummary[] }) {
  const [isOpen, setIsOpen] = useState(false);
  const [partial, setPartial] = useState<AlertRuleSummary[]>([]);
  const apiClient = useApiClient();
  const inline = Boolean(onViewRules || !existingRules.length);
  const needsPlatforms = isMobile && !platforms?.length;
  const coverage = useMemo(
    () =>
      needsPlatforms
        ? undefined
        : getRuleCoverage({ serviceName, environment, isMobile, platforms }, existingRules),
    [needsPlatforms, serviceName, environment, isMobile, platforms, existingRules]
  );
  const needsHistory = !coverage || ((inline || isOpen) && coverage.missing.length > 0);
  const {
    value: history,
    loading,
    error,
  } = useAbortableAsync(
    ({ signal }) =>
      needsHistory
        ? apiClient.fetch('GET /internal/digital_experience/alerts/history', {
            params: { query: { serviceName, environment, isMobile } },
            signal,
          })
        : undefined,
    [apiClient, serviceName, environment, isMobile, needsHistory],
    { clearValueOnNext: true }
  );
  const pending = needsHistory && (loading || (!history && !error));
  const resolvedCoverage = useMemo(() => {
    if (coverage || pending) return coverage;
    return getRuleCoverage(
      { serviceName, environment, isMobile, platforms: history?.platforms },
      existingRules
    );
  }, [coverage, pending, serviceName, environment, isMobile, history, existingRules]);
  if (!resolvedCoverage) return <EuiLoadingSpinner />;
  const { missing, disabled } = resolvedCoverage;
  const unknownPlatform = needsPlatforms && !history?.platforms?.length;
  const count = missing.length + disabled.length;
  const finish = (created: AlertRuleSummary[]) => {
    setIsOpen(false);
    setPartial([]);
    onCreated(created);
  };
  const content = (
    <>
      {disabled.length > 0 && <DisabledRules rules={disabled} />}
      {unknownPlatform && (
        <KbnWarningCallout
          size="s"
          title={i18n.translate('xpack.digitalExperience.recommendations.unknownPlatformTitle', {
            defaultMessage:
              'Could not determine the mobile platform. Only crash-free session coverage was checked.',
          })}
        />
      )}
      {!unknownPlatform && count === 0 && (
        <EuiText size="s">
          {i18n.translate('xpack.digitalExperience.recommendations.alreadyConfiguredText', {
            defaultMessage: 'All recommended signals are covered.',
          })}
        </EuiText>
      )}
      {pending && <EuiLoadingSpinner />}
      {!pending && missing.length > 0 && (
        <MissingRules
          serviceName={serviceName}
          isMobile={isMobile}
          environment={environment}
          history={history}
          missing={missing}
          created={partial}
          onCreated={finish}
          onPartial={setPartial}
        />
      )}
      {missing.length === 0 && onViewRules && (
        <EuiButtonEmpty
          {...getEbtProps(viewRulesEbt)}
          data-test-subj="digitalExperienceRecommendedAlertsButton"
          onClick={onViewRules}
        >
          {viewRulesLabel}
        </EuiButtonEmpty>
      )}
    </>
  );
  if (inline) return content;
  return (
    <>
      <EuiButton
        size="s"
        iconType="bulb"
        {...getEbtProps({
          action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_ALL,
          element: 'digital_experience_alert_recommendations',
        })}
        onClick={() => setIsOpen(true)}
        data-test-subj="digitalExperienceRecommendationsButton"
      >
        {i18n.translate('xpack.digitalExperience.recommendations.openButton', {
          defaultMessage: 'Recommendations',
        })}
        {count > 0 && ` (${count})`}
      </EuiButton>
      {isOpen && (
        <RecommendationFlyout
          serviceName={serviceName}
          environment={environment}
          onClose={() => (partial.length ? finish(partial) : setIsOpen(false))}
        >
          {content}
        </RecommendationFlyout>
      )}
    </>
  );
}

function MissingRules({
  serviceName,
  isMobile,
  environment,
  history,
  missing,
  created,
  onCreated,
  onPartial,
}: RecommendationScope & {
  history?: AlertHistoryResponse;
  missing: AlertHistorySignal[];
  created: AlertRuleSummary[];
  onCreated: Props['onCreated'];
  onPartial: Props['onCreated'];
}) {
  const apiClient = useApiClient();
  const { notifications } = useKibanaServices();
  const [routingTags, setRoutingTags] = useState<string[]>([DIGITAL_EXPERIENCE_ALERT_TAG]);
  const [edits, setEdits] = useState<
    Partial<Record<AlertHistorySignal, { selected?: boolean; display?: string }>>
  >({});
  const [failed, setFailed] = useState<AlertHistorySignal[]>([]);
  const [saving, setSaving] = useRecommendationSaving();
  const recommendations = useMemo(
    () =>
      getRecommendations({ serviceName, environment, isMobile }, missing, history?.series ?? {}),
    [serviceName, environment, isMobile, missing, history]
  );
  const rows: RecommendationRow[] = recommendations
    .filter(({ signal }) => !failed.length || failed.includes(signal))
    .map((row) => {
      const {
        signal,
        input: { templateId },
      } = row;
      const edited = edits[signal]?.display;
      const display = edited ?? String(thresholdToDisplayNumber(templateId, row.threshold));
      const threshold =
        edited === undefined ? row.threshold : displayNumberToThreshold(templateId, Number(edited));
      const invalid =
        !Number.isFinite(threshold) ||
        threshold <= 0 ||
        (isMobile && threshold > 1) ||
        (signal === 'traffic' && !Number.isInteger(threshold));
      const selected = edits[signal]?.selected ?? row.selected;
      return {
        ...row,
        display,
        threshold: invalid ? row.threshold : threshold,
        invalid,
        selected,
        preview: selected && !invalid ? previewEpisodes(signal, row.values, threshold) : undefined,
        adjusted: row.adjusted && threshold === row.threshold,
      };
    });
  const selected = rows.filter((row) => row.selected);
  const invalid = selected.some((row) => row.invalid);
  const breaching = selected.filter((row) => row.preview?.latestBreach);
  const submit = async () => {
    if (saving || invalid || !selected.length) return;
    setSaving(true);
    const results = await Promise.allSettled(
      selected.map(({ input, threshold }) =>
        apiClient.fetch('POST /internal/digital_experience/alerts', {
          params: {
            body: {
              ...input,
              threshold,
              routingTags: routingTags.length ? routingTags : [DIGITAL_EXPERIENCE_ALERT_TAG],
            },
          },
        })
      )
    );
    const saved = [...created];
    const failures: AlertHistorySignal[] = [];
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') saved.push(result.value);
      else failures.push(selected[index].signal);
    });
    setSaving(false);
    if (failures.length) {
      onPartial(saved);
      setFailed(failures);
      return;
    }
    notifications.toasts.addSuccess({
      title: i18n.translate('xpack.digitalExperience.recommendations.createdTitle', {
        defaultMessage:
          'Created {count, plural, one {# alert rule} other {# alert rules}} for {serviceName}',
        values: { count: saved.length, serviceName },
      }),
    });
    onCreated(saved);
  };
  return (
    <>
      <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
        <EuiIcon type="bell" color="primary" aria-hidden={true} />
        <EuiTitle size="xs">
          <h3>
            {i18n.translate('xpack.digitalExperience.recommendations.rulesTitle', {
              defaultMessage: 'Recommended alert rules',
            })}
          </h3>
        </EuiTitle>
        <EuiIconTip
          type="info"
          content={
            isMobile
              ? i18n.translate('xpack.digitalExperience.recommendations.mobileThresholdsHelp', {
                  defaultMessage:
                    'Mobile rules start with template thresholds. Use the last 7 days to review them before creating rules. Thresholds stay fixed after creation.',
                })
              : i18n.translate('xpack.digitalExperience.recommendations.thresholdsHelp', {
                  defaultMessage:
                    'With enough history, vital thresholds use the higher of the poor boundary and the 99th percentile of 15-minute p75 values. The traffic floor is half the 10th percentile of session counts. Thresholds stay fixed after creation.',
                })
          }
        />
      </EuiFlexGroup>
      <EuiSpacer size="xs" />
      <EuiText size="s" color="subdued">
        {i18n.translate('xpack.digitalExperience.recommendations.scopeText', {
          defaultMessage: '{serviceName} · {environment} · Check every 5 minutes',
          values: {
            serviceName,
            environment: environment
              ? getEnvironmentLabel(environment)
              : i18n.translate('xpack.digitalExperience.recommendations.allEnvironmentsLabel', {
                  defaultMessage: 'All environments',
                }),
          },
        })}
      </EuiText>
      <EuiSpacer size="s" />
      {!history && (
        <KbnWarningCallout
          announceOnMount
          size="s"
          title={i18n.translate('xpack.digitalExperience.recommendations.historyErrorTitle', {
            defaultMessage: 'History unavailable. Using template thresholds.',
          })}
        />
      )}
      {failed.length > 0 && (
        <KbnDangerCallout
          announceOnMount
          size="s"
          title={i18n.translate('xpack.digitalExperience.recommendations.saveErrorTitle', {
            defaultMessage:
              'Created {count, number}. Could not create: {names}. Retry the remaining rules.',
            values: {
              count: created.length,
              names: i18n.formatList(
                'conjunction',
                failed.map((signal) => signalLabels[signal])
              ),
            },
          })}
          actionProps={
            created.length
              ? {
                  primary: {
                    children: viewRulesLabel,
                    ...getEbtProps(viewRulesEbt),
                    onClick: () => onCreated(created),
                    disabled: saving,
                  },
                }
              : undefined
          }
        />
      )}
      <RecommendationTable
        rows={rows}
        disabled={saving}
        onChange={(signal, change) =>
          setEdits((current) => ({ ...current, [signal]: { ...current[signal], ...change } }))
        }
      />
      {breaching.length > 0 && (
        <KbnWarningCallout
          size="s"
          title={i18n.translate('xpack.digitalExperience.recommendations.latestBreachTitle', {
            defaultMessage:
              'These rules breached their thresholds in the last complete 15-minute interval and may fire immediately: {names}.',
            values: {
              names: i18n.formatList(
                'conjunction',
                breaching.map(({ signal }) => signalLabels[signal])
              ),
            },
          })}
        />
      )}
      {invalid && (
        <EuiText color="danger" size="s">
          {i18n.translate('xpack.digitalExperience.recommendations.invalidThresholdText', {
            defaultMessage:
              'Enter positive thresholds. Session counts must be whole numbers and mobile rates cannot exceed 100%.',
          })}
        </EuiText>
      )}
      {rows.some((row) => row.signal === 'traffic' && !row.selected && !row.adjusted) && (
        <EuiText color="subdued" size="xs">
          {i18n.translate('xpack.digitalExperience.recommendations.lowTrafficText', {
            defaultMessage:
              'Traffic drop is optional. Review the session floor before enabling it for low or irregular traffic.',
          })}
        </EuiText>
      )}
      <EuiSpacer size="m" />
      <EuiFlexGroup alignItems="center" gutterSize="l">
        <EuiFlexItem>
          <RoutingTagsField routingTags={routingTags} onChange={setRoutingTags} />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButton
            fill
            size="s"
            isLoading={saving}
            disabled={saving || invalid || !selected.length}
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CREATE_ALERT,
              element: 'digital_experience_create_recommended_alerts',
            })}
            onClick={submit}
            data-test-subj="digitalExperienceCreateRecommendedAlerts"
          >
            {i18n.translate('xpack.digitalExperience.recommendations.createButton', {
              defaultMessage: 'Create {count, plural, one {# rule} other {# rules}}',
              values: { count: selected.length },
            })}
          </EuiButton>
        </EuiFlexItem>
      </EuiFlexGroup>
    </>
  );
}
