/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useReducer, useRef } from 'react';
import { useHistory } from 'react-router-dom';
import useLocalStorage from 'react-use/lib/useLocalStorage';
import {
  EuiBadge,
  EuiButton,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIconTip,
  EuiSelect,
  EuiSpacer,
  EuiSwitch,
  EuiText,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { KbnInfoCallout } from '@kbn/ui-callout';
import { APPLICATION_SOURCE } from '../../../../common/application_source';
import type { ExperienceRating } from '../../../../common/experience_rating';
import { MOBILE_MAX_CRASH_DELAY_HOURS } from '../../../../common/sessions';
import type { MobileSessionSummary } from '../../../../common/mobile/sessions';
import { useSessionsStatus } from '../../../application/sessions_status_provider';
import { MobileRatingInfo } from '../../../components/experience_info';
import { LoadErrorPrompt } from '../../../components/load_error_prompt';
import { useApplicationLinks } from '../../../hooks/use_application_links';
import {
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
  MOBILE_SESSIONS_EBT_ELEMENTS,
} from '../../../ebt_constants';
import { useFormatters } from '../../../hooks/use_formatters';
import { useKibanaServices } from '../../../hooks/use_kibana_services';
import { useTimeRange } from '../../../hooks/use_time_range';
import { EXPERIENCE_OPTIONS } from '../../../utils/experience_ratings';
import { DURATION_BUCKETS, type DurationBucket } from '../../../utils/sessions_list_query';
import { SessionsUpdatedAt } from '../../sessions/components/sessions_updated_at';
import { MobileSummariesCallout } from '../mobile_overview/mobile_summaries_callout';
import { MobileToolbar, useMobileFilterState } from '../mobile_overview/mobile_toolbar';
import { MobileSessionsHistogram } from './components/mobile_sessions_histogram';
import { MobileSessionsKpis } from './components/mobile_sessions_kpis';
import { MobileSessionsTable } from './components/mobile_sessions_table';
import {
  useMobileSessions,
  useMobileSessionsHistogram,
  useResolvedMobileSessionsScope,
} from './hooks/use_mobile_sessions';
import { useMobileSessionsQuery } from './hooks/use_mobile_sessions_query';

const CHART_COLLAPSED_KEY = 'xpack.digitalExperience.mobileSessions.chartCollapsed';

const DURATION_OPTIONS = [
  {
    value: '',
    text: i18n.translate('xpack.digitalExperience.mobileSessions.duration.any', {
      defaultMessage: 'Any duration',
    }),
  },
  ...DURATION_BUCKETS.map(({ id, label }) => ({ value: id, text: label })),
];

export function MobileSessionsTab({ serviceName }: { serviceName: string }) {
  const history = useHistory();
  const formatters = useFormatters();
  const { application } = useKibanaServices();
  const { setTimeRange } = useTimeRange();
  const { status } = useSessionsStatus();
  const { sessionHref } = useApplicationLinks(serviceName, APPLICATION_SOURCE.otel);
  const {
    state,
    setDuration,
    setExperience,
    toggleIssue,
    clearIssues,
    setIncludeBackground,
    setSort,
    setPage,
    resetPage,
    setPerPage,
    clearListFilters,
  } = useMobileSessionsQuery();
  const { isFiltered: hasToolbarFilters, clearFiltersButton } = useMobileFilterState('sessions');

  const [refreshId, triggerRefresh] = useReducer((id: number) => id + 1, 0);
  const { resolvedQuery, scopeKey, filtersKey } = useResolvedMobileSessionsScope(
    serviceName,
    state,
    refreshId
  );

  // Reset pagination when toolbar scope (time range, environment, facets, KQL) narrows results,
  // unless Back/Forward (POP) restored the URL together with its page.
  const previousFiltersKey = useRef(filtersKey);
  useEffect(() => {
    if (previousFiltersKey.current === filtersKey) {
      return;
    }
    previousFiltersKey.current = filtersKey;
    if (state.page > 0 && history.action !== 'POP') {
      resetPage();
    }
  }, [filtersKey, state.page, history, resetPage]);

  const [chartCollapsed = false, setChartCollapsed] = useLocalStorage<boolean>(
    CHART_COLLAPSED_KEY,
    false
  );
  const toggleChart = useCallback(
    () => setChartCollapsed(!chartCollapsed),
    [chartCollapsed, setChartCollapsed]
  );

  const { data, isLoading, error, updatedAt } = useMobileSessions(
    serviceName,
    state,
    resolvedQuery,
    scopeKey
  );
  const histogramState = useMobileSessionsHistogram(
    serviceName,
    state,
    resolvedQuery,
    scopeKey,
    !chartCollapsed
  );

  const handleRefresh = useCallback(() => {
    triggerRefresh();
  }, []);

  const buildSessionHref = useCallback(
    (session: MobileSessionSummary) =>
      sessionHref(session.sessionId, state.urlQuery, undefined, {
        cluster: session.cluster ?? undefined,
      }),
    [sessionHref, state.urlQuery]
  );

  const handleNavigate = useCallback(
    (session: MobileSessionSummary) => {
      application.navigateToUrl(buildSessionHref(session));
    },
    [application, buildSessionHref]
  );

  // Where the list's window starts, resolved: the URL's range can be relative, as `now-90d`.
  const resolvedStartMs = Date.parse(resolvedQuery.start);
  const experienceCounts = data?.kpis.experienceCounts;
  const experienceOptions = [
    {
      value: '',
      text: i18n.translate('xpack.digitalExperience.mobileSessions.experience.any', {
        defaultMessage: 'Any experience',
      }),
    },
    ...EXPERIENCE_OPTIONS.map(({ value, label }) => ({
      value,
      text: experienceCounts
        ? i18n.translate('xpack.digitalExperience.mobileSessions.experience.optionWithCount', {
            defaultMessage: '{rating} ({count})',
            values: { rating: label, count: formatters.formatNumber(experienceCounts[value]) },
          })
        : label,
    })),
  ];
  const backgroundHidden = data?.kpis.backgroundOnlyHidden ?? 0;
  const hasAnyFilters = hasToolbarFilters || state.hasActiveListFilters;

  return (
    <div data-test-subj="digitalExperienceMobileSessionsTab">
      <MobileToolbar
        tab="sessions"
        filterOptions={data?.filterOptions}
        environments={data?.environments}
        isLoading={isLoading}
        onRefresh={handleRefresh}
      />

      <EuiSpacer size="s" />

      <EuiFlexGroup alignItems="center" gutterSize="s" responsive wrap>
        <EuiFlexItem grow={false}>
          <EuiSelect
            compressed
            aria-label={i18n.translate('xpack.digitalExperience.mobileSessions.durationAria', {
              defaultMessage: 'Session duration filter',
            })}
            options={DURATION_OPTIONS}
            value={state.duration ?? ''}
            onChange={(event) =>
              setDuration((event.target.value || undefined) as DurationBucket | undefined)
            }
            data-test-subj="digitalExperienceMobileSessionsDuration"
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
              element: MOBILE_SESSIONS_EBT_ELEMENTS.DURATION_FILTER,
            })}
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiSelect
                compressed
                aria-label={i18n.translate(
                  'xpack.digitalExperience.mobileSessions.experienceAria',
                  {
                    defaultMessage: 'Session experience filter',
                  }
                )}
                options={experienceOptions}
                value={state.experience ?? ''}
                onChange={(event) =>
                  setExperience((event.target.value || undefined) as ExperienceRating | undefined)
                }
                data-test-subj="digitalExperienceMobileSessionsExperience"
                {...getEbtProps({
                  action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
                  element: MOBILE_SESSIONS_EBT_ELEMENTS.EXPERIENCE_FILTER,
                })}
              />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <MobileRatingInfo />
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiSwitch
                compressed
                label={i18n.translate(
                  'xpack.digitalExperience.mobileSessions.includeBackgroundLabel',
                  { defaultMessage: 'Include background-only' }
                )}
                checked={state.includeBackground}
                onChange={(event) => setIncludeBackground(event.target.checked)}
                data-test-subj="digitalExperienceMobileSessionsIncludeBackground"
              />
            </EuiFlexItem>
            {!state.includeBackground && backgroundHidden > 0 && (
              <EuiFlexItem grow={false}>
                <EuiBadge
                  color="hollow"
                  data-test-subj="digitalExperienceMobileSessionsBackgroundHidden"
                >
                  {i18n.translate('xpack.digitalExperience.mobileSessions.backgroundHiddenBadge', {
                    defaultMessage: '{count} hidden',
                    values: { count: formatters.formatNumber(backgroundHidden) },
                  })}
                </EuiBadge>
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiIconTip
            size="s"
            color="subdued"
            content={i18n.translate('xpack.digitalExperience.mobileSessions.definitionTooltip', {
              defaultMessage:
                'Sessions are grouped by SDK session ID (reset after inactivity or cold launch). Users are counted by distinct app installation ID. Delayed iOS crash reports exported within {hours} hours are placed on their original session.',
              values: { hours: MOBILE_MAX_CRASH_DELAY_HOURS },
            })}
            aria-label={i18n.translate('xpack.digitalExperience.mobileSessions.definitionAria', {
              defaultMessage: 'About mobile sessions',
            })}
          />
        </EuiFlexItem>
        <EuiFlexItem />
        <EuiFlexItem grow={false}>
          <SessionsUpdatedAt updatedAt={updatedAt} timeZone={formatters.timeZone} />
        </EuiFlexItem>
      </EuiFlexGroup>

      <EuiSpacer size="m" />

      <MobileSummariesCallout
        status={status}
        rangeStart={Number.isFinite(resolvedStartMs) ? resolvedStartMs : Date.now()}
        hasNoComparison={data?.kpis.previous === null}
      />

      {data?.isPartial && (
        <>
          <KbnInfoCallout
            size="s"
            title={i18n.translate('xpack.digitalExperience.mobileSessions.partialAccessTitle', {
              defaultMessage: 'Partial session data',
            })}
            text={i18n.translate('xpack.digitalExperience.mobileSessions.partialAccessText', {
              defaultMessage:
                'You do not have read access to all mobile session summary indices, so counts and rows may be incomplete.',
            })}
          />
          <EuiSpacer size="m" />
        </>
      )}

      {error && (
        <>
          <LoadErrorPrompt
            data-test-subj="digitalExperienceMobileSessionsError"
            retryDataTestSubj="digitalExperienceMobileSessionsRetry"
            retryEbtElement="mobileSessionsRetry"
            title={i18n.translate('xpack.digitalExperience.mobileSessions.loadErrorTitle', {
              defaultMessage: 'Could not load mobile sessions',
            })}
            error={error}
            onRetry={handleRefresh}
          />
          <EuiSpacer size="m" />
        </>
      )}

      <MobileSessionsKpis
        kpis={data?.kpis}
        selectedIssues={state.selectedIssues}
        isLoading={isLoading}
        formatters={formatters}
        onToggleIssue={toggleIssue}
        onClearIssues={clearIssues}
      />

      <EuiSpacer size="m" />

      <MobileSessionsHistogram
        histogram={histogramState.histogram}
        selected={state.selectedIssues}
        isLoading={histogramState.isLoading}
        error={histogramState.error}
        onRetry={histogramState.refresh}
        isCollapsed={chartCollapsed}
        onToggle={toggleChart}
        onTimeRangeSelect={setTimeRange}
      />

      <EuiSpacer size="m" />

      {!isLoading && !error && data && data.sessions.length === 0 ? (
        <EuiEmptyPrompt
          iconType="listBullet"
          title={
            <h3>
              {hasAnyFilters
                ? i18n.translate('xpack.digitalExperience.mobileSessions.emptyFilteredTitle', {
                    defaultMessage: 'No mobile sessions match the current filters',
                  })
                : i18n.translate('xpack.digitalExperience.mobileSessions.emptyTitle', {
                    defaultMessage: 'No mobile sessions in this time range',
                  })}
            </h3>
          }
          body={
            <EuiText size="s" color="subdued">
              {hasAnyFilters
                ? i18n.translate('xpack.digitalExperience.mobileSessions.emptyFilteredBody', {
                    defaultMessage:
                      'Try clearing one or more filters, expanding the time range, or including background-only sessions.',
                  })
                : i18n.translate('xpack.digitalExperience.mobileSessions.emptyBody', {
                    defaultMessage:
                      'Mobile sessions appear here once EDOT Android or EDOT iOS events are summarized.',
                  })}
            </EuiText>
          }
          actions={
            hasAnyFilters ? (
              <EuiFlexGroup gutterSize="s" justifyContent="center" responsive={false}>
                {state.hasActiveListFilters && (
                  <EuiFlexItem grow={false}>
                    <EuiButton
                      size="s"
                      onClick={clearListFilters}
                      data-test-subj="digitalExperienceMobileSessionsResetFilters"
                      {...getEbtProps({
                        action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CLEAR_FILTERS,
                        element: MOBILE_SESSIONS_EBT_ELEMENTS.RESET_FILTERS,
                      })}
                    >
                      {i18n.translate('xpack.digitalExperience.mobileSessions.resetListFilters', {
                        defaultMessage: 'Reset session filters',
                      })}
                    </EuiButton>
                  </EuiFlexItem>
                )}
                {clearFiltersButton && <EuiFlexItem grow={false}>{clearFiltersButton}</EuiFlexItem>}
              </EuiFlexGroup>
            ) : undefined
          }
        />
      ) : (
        <MobileSessionsTable
          sessions={data?.sessions ?? []}
          total={data?.total ?? 0}
          state={state}
          isLoading={isLoading}
          formatters={formatters}
          sessionHref={buildSessionHref}
          onNavigate={handleNavigate}
          onSortChange={setSort}
          onPageChange={setPage}
          onPerPageChange={setPerPage}
        />
      )}
    </div>
  );
}
