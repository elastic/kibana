/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import {
  EPISODE_SOURCE_FILTER_UNIVERSAL,
  type EpisodesFilterState,
} from '@kbn/alerting-v2-common-queries';
import {
  EpisodesTable,
  type EpisodesTableServices,
} from '@kbn/alerting-v2-episodes-ui/components/episodes_table';
import { useInvalidateEpisodeQueries } from '@kbn/alerting-v2-episodes-ui/hooks/use_invalidate_episode_queries';
import { createObservabilityAlertingV2Host } from '@kbn/deeplinks-observability';
import type { TimeRange } from '@kbn/es-query';
import { i18n } from '@kbn/i18n';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { AlertRuleSummary } from '../../../common/types/alerts';
import type { MobilePlatform } from '../../../common/types/applications';
import { LoadErrorPrompt } from '../../components/load_error_prompt';
import { useAlertingRulesListHref } from '../../hooks/use_alerting_rule_href';
import { useApiClient } from '../../hooks/use_api_client';
import { useEnvironment } from '../../hooks/use_environment';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { useTimeRange } from '../../hooks/use_time_range';
import { useCreateAlert } from './create_alert_context';
import { IncompleteRuleList, RecommendedAlerts } from './recommended_alerts';

const TABLE_MIN_HEIGHT = 200;
const TABLE_MAX_HEIGHT = 480;

function EmbeddedAlertsTable({
  filterState,
  timeRange,
  refreshToken,
}: {
  filterState: EpisodesFilterState;
  timeRange: TimeRange;
  refreshToken: number;
}) {
  const services = useKibana<EpisodesTableServices>().services;
  const invalidateEpisodeQueries = useInvalidateEpisodeQueries();
  const lastRefresh = useRef(refreshToken);

  useEffect(() => {
    if (lastRefresh.current === refreshToken) {
      return;
    }
    lastRefresh.current = refreshToken;
    invalidateEpisodeQueries();
  }, [invalidateEpisodeQueries, refreshToken]);

  return (
    <EpisodesTable
      services={services}
      filterState={filterState}
      timeRange={timeRange}
      minHeight={TABLE_MIN_HEIGHT}
      maxHeight={TABLE_MAX_HEIGHT}
      showLimitedResultsNotice={false}
    />
  );
}

/**
 * Application Alerts tab: embeds Universal Alerting's shared episodes table scoped to this
 * application's rules, links to Universal Alerting's tag-filtered Rules list to manage rules,
 * and surfaces recommended alert rules when signals aren't covered yet.
 */
export function AlertsTab({
  serviceName,
  isMobile = false,
  platforms,
}: {
  serviceName: string;
  isMobile?: boolean;
  platforms?: readonly MobilePlatform[];
}) {
  const apiClient = useApiClient();
  const services = useKibanaServices();
  const { alertingVTwo } = services;
  const { environment } = useEnvironment();
  const { timeRange } = useTimeRange();
  const { available, canReadRules, canManageRules, canReadAlerts, isStatusLoading, rulesRevision } =
    useCreateAlert();
  const rulesListHref = useAlertingRulesListHref();

  const [rules, setRules] = useState<AlertRuleSummary[]>([]);
  const [rulesTruncated, setRulesTruncated] = useState(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<Error | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);

  const loadRules = useCallback(
    async (signal?: AbortSignal) => {
      setIsLoading(true);
      setError(null);
      try {
        const rulesResponse = await apiClient.fetch('GET /internal/digital_experience/alerts', {
          params: { query: { serviceName } },
          signal,
        });
        if (!signal?.aborted) {
          setRules(rulesResponse.rules);
          setRulesTruncated(Boolean(rulesResponse.truncated));
        }
      } catch (err: unknown) {
        if (!signal?.aborted) {
          setError(err instanceof Error ? err : new Error(String(err)));
        }
      } finally {
        if (!signal?.aborted) {
          setIsLoading(false);
        }
      }
    },
    [apiClient, serviceName]
  );

  useEffect(() => {
    if (isStatusLoading || !canReadRules) {
      setIsLoading(false);
      return;
    }
    const controller = new AbortController();
    void loadRules(controller.signal);
    return () => controller.abort();
  }, [canReadRules, isStatusLoading, loadRules, rulesRevision]);

  const handleRefresh = useCallback(() => {
    void loadRules();
    setRefreshToken((current) => current + 1);
  }, [loadRules]);

  const hostApp = useMemo(
    () =>
      alertingVTwo
        ? createObservabilityAlertingV2Host(alertingVTwo.createAlertingV2HostApp)
        : undefined,
    [alertingVTwo]
  );

  const ruleIds = useMemo(() => rules.map((rule) => rule.id), [rules]);

  const filterState = useMemo<EpisodesFilterState>(
    () => ({
      sources: [EPISODE_SOURCE_FILTER_UNIVERSAL],
      status: ['active'],
      ruleIds,
    }),
    [ruleIds]
  );

  const episodesTimeRange = useMemo<TimeRange>(
    () => ({ from: timeRange.rangeFrom, to: timeRange.rangeTo }),
    [timeRange.rangeFrom, timeRange.rangeTo]
  );

  if (!isStatusLoading && !available) {
    return (
      <EuiEmptyPrompt
        data-test-subj="digitalExperienceAlertsUnavailable"
        iconType="bell"
        title={
          <h2>
            {i18n.translate('xpack.digitalExperience.alerts.tab.unavailableTitle', {
              defaultMessage: 'Universal Alerting is not enabled',
            })}
          </h2>
        }
        body={
          <p>
            {i18n.translate('xpack.digitalExperience.alerts.tab.unavailableBody', {
              defaultMessage:
                'Enable Universal Alerting to create and view Digital Experience alert rules for this application.',
            })}
          </p>
        }
      />
    );
  }

  if (!isStatusLoading && !canReadRules) {
    return (
      <EuiEmptyPrompt
        data-test-subj="digitalExperienceAlertsNoPrivileges"
        iconType="lock"
        title={
          <h2>
            {i18n.translate('xpack.digitalExperience.alerts.tab.noPrivilegesTitle', {
              defaultMessage: 'You need access to Universal Alerting rules',
            })}
          </h2>
        }
        body={
          <p>
            {i18n.translate('xpack.digitalExperience.alerts.tab.noPrivilegesBody', {
              defaultMessage:
                'Viewing the alert rules of this application requires the Universal Alerting Rules Read privilege. Ask your administrator for access.',
            })}
          </p>
        }
      />
    );
  }

  if (error) {
    return (
      <LoadErrorPrompt
        data-test-subj="digitalExperienceAlertsError"
        retryDataTestSubj="digitalExperienceAlertsRetry"
        retryEbtElement="digital_experience_alerts_retry"
        title={i18n.translate('xpack.digitalExperience.alerts.tab.loadErrorTitle', {
          defaultMessage: 'Could not load alerts',
        })}
        error={error}
        onRetry={handleRefresh}
      />
    );
  }

  const recommendations = !rulesTruncated &&
    canManageRules &&
    canReadRules &&
    !isLoading &&
    !isStatusLoading && (
      <RecommendedAlerts
        key={JSON.stringify([serviceName, environment, isMobile])}
        serviceName={serviceName}
        environment={environment}
        isMobile={isMobile}
        platforms={platforms}
        existingRules={rules}
        onCreated={(created) => {
          setRules((current) => [...current, ...created]);
          setRefreshToken((current) => current + 1);
        }}
      />
    );

  const AlertsProvider = alertingVTwo?.AlertsProvider;

  return (
    <div data-test-subj="digitalExperienceAlertsTab">
      <EuiFlexGroup alignItems="center" justifyContent="spaceBetween" responsive={false}>
        <EuiFlexItem>
          <EuiTitle size="s">
            <h2>
              {i18n.translate('xpack.digitalExperience.alerts.tab.heading', {
                defaultMessage: 'Alerts',
              })}
            </h2>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFlexGroup gutterSize="s" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="s"
                iconType="refresh"
                isLoading={isLoading}
                onClick={handleRefresh}
                data-test-subj="digitalExperienceAlertsRefresh"
              >
                {i18n.translate('xpack.digitalExperience.alerts.tab.refresh', {
                  defaultMessage: 'Refresh',
                })}
              </EuiButtonEmpty>
            </EuiFlexItem>
            {rulesListHref && (
              <EuiFlexItem grow={false}>
                <EuiButton
                  size="s"
                  iconType="external"
                  iconSide="right"
                  href={rulesListHref}
                  target="_blank"
                  data-test-subj="digitalExperienceManageRulesButton"
                >
                  {i18n.translate('xpack.digitalExperience.alerts.tab.manageRules', {
                    defaultMessage: 'Manage rules',
                  })}
                </EuiButton>
              </EuiFlexItem>
            )}
            {rules.length > 0 && recommendations && (
              <EuiFlexItem grow={false}>{recommendations}</EuiFlexItem>
            )}
          </EuiFlexGroup>
        </EuiFlexItem>
      </EuiFlexGroup>

      <EuiSpacer size="m" />

      {rulesTruncated && (
        <>
          <IncompleteRuleList />
          <EuiSpacer size="m" />
        </>
      )}

      {rules.length === 0 && recommendations && (
        <>
          <EuiPanel
            hasBorder
            paddingSize="m"
            data-test-subj="digitalExperienceRecommendedAlertsPanel"
          >
            {recommendations}
          </EuiPanel>
          <EuiSpacer size="m" />
        </>
      )}

      <EuiPanel hasBorder paddingSize="m" data-test-subj="digitalExperienceActiveAlertsPanel">
        <EuiTitle size="xs">
          <h3>
            {i18n.translate('xpack.digitalExperience.alerts.tab.activeTitle', {
              defaultMessage: 'Active alerts',
            })}
          </h3>
        </EuiTitle>
        <EuiSpacer size="s" />

        {!canReadAlerts ? (
          <EuiText
            size="s"
            color="subdued"
            data-test-subj="digitalExperienceActiveAlertsNoPrivileges"
          >
            <p>
              {i18n.translate('xpack.digitalExperience.alerts.tab.activeNoPrivileges', {
                defaultMessage:
                  'Viewing active alerts requires the Universal Alerting Alerts Read privilege.',
              })}
            </p>
          </EuiText>
        ) : isLoading && rules.length === 0 ? (
          <EuiLoadingSpinner size="m" />
        ) : rules.length === 0 ? (
          <EuiText size="s" color="subdued" data-test-subj="digitalExperienceActiveAlertsEmpty">
            <p>
              {canManageRules
                ? i18n.translate('xpack.digitalExperience.alerts.tab.rulesEmpty', {
                    defaultMessage:
                      'No alert rules for this application yet. Create one from here or directly from Overview KPIs, Core Web Vitals, pages, or errors.',
                  })
                : i18n.translate('xpack.digitalExperience.alerts.tab.rulesEmptyReadOnly', {
                    defaultMessage: 'No alert rules for this application yet.',
                  })}
            </p>
          </EuiText>
        ) : AlertsProvider && hostApp ? (
          <AlertsProvider coreStart={services} hostApp={hostApp}>
            <EmbeddedAlertsTable
              filterState={filterState}
              timeRange={episodesTimeRange}
              refreshToken={refreshToken}
            />
          </AlertsProvider>
        ) : null}
      </EuiPanel>
    </div>
  );
}
