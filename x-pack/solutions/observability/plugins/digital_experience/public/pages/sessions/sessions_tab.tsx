/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { omit } from 'lodash';
import useLocalStorage from 'react-use/lib/useLocalStorage';
import { useHistory } from 'react-router-dom';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiCode,
  EuiEmptyPrompt,
  EuiLink,
  EuiLoadingLogo,
  EuiSpacer,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { KbnInfoCallout } from '@kbn/ui-callout';
import { EBT_CLICK_ACTIONS, getEbtProps } from '@kbn/ebt-click';
import { getDateISORange } from '@kbn/timerange';
import { SESSIONS_LOOKBACK_DAYS, type SessionsStatus } from '../../../common/sessions';
import type { ApplicationSource } from '../../../common/types/applications';
import { LoadErrorPrompt } from '../../components/load_error_prompt';
import { UnappliedFiltersNote } from '../../components/unapplied_filters_note';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, SESSIONS_EBT_ELEMENTS } from '../../ebt_constants';
import { useApplicationLinks } from '../../hooks/use_application_links';
import { useDigitalExperienceParams } from '../../hooks/use_digital_experience_params';
import { useEnvironment } from '../../hooks/use_environment';
import { useEqualValue } from '../../hooks/use_equal_value';
import { useFormatters } from '../../hooks/use_formatters';
import { useClustersWithSummaries } from '../../hooks/use_clusters_with_summaries';
import { useIndices } from '../../hooks/use_indices';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { useOverviewFilters } from '../../hooks/use_overview_filters';
import { useRemoteClustersStatusState } from '../../hooks/use_remote_clusters_status';
import { useTimeRange, type TimeRange } from '../../hooks/use_time_range';
import { useVisibleColumns } from '../../hooks/use_visible_columns';
import { EDOT_BROWSER_DOCS_URL } from '../../utils/doc_links';
import { SessionsFilters } from './components/sessions_filters';
import { SessionsHistogram } from './components/sessions_histogram';
import { SessionsKpis } from './components/sessions_kpis';
import { SessionsUpdatedAt } from './components/sessions_updated_at';
import {
  EnableError,
  EnableSessionsPrompt,
  SessionsRetentionCallout,
  SessionsRetentionErrorCallout,
  SessionsStatusCallout,
} from './components/sessions_status_prompts';
import {
  SESSIONS_HIDDEN_BY_DEFAULT,
  SESSIONS_OPTIONAL_COLUMN_IDS,
  SessionsTable,
} from './components/sessions_table';
import { useCheckForSessions } from './hooks/use_check_for_sessions';
import { useEmptyListCheck } from './hooks/use_empty_list_check';
import { useSessionsList } from './hooks/sessions_list_request';
import { useSessionsHistogram } from './hooks/use_sessions_histogram';
import { useSessionsListQuery } from './hooks/use_sessions_list_query';
import { ISSUE_TILES, type IssueTile } from '../../utils/sessions_kpi_changes';
import { useSessionsStatus } from '../../application/sessions_status_provider';
import type { SessionDetailFocus } from '../../utils/session_detail_focus';
import { pickSessionsListQuery } from '../../utils/sessions_list_query';

/** The attribute EDOT Browser stamps on every span and log of a session. */
const SESSION_ID_FIELD = 'session.id';

/** Per application: the columns an application's sessions are read by are its own. */
const hiddenColumnsStorageKey = (serviceName: string) =>
  `xpack.digitalExperience.sessions.hiddenColumns.${serviceName}`;

const CHART_COLLAPSED_STORAGE_KEY = 'xpack.digitalExperience.sessions.chartCollapsed';

const ISSUE_PARAMS = {
  jsErrors: 'withJsErrors',
  failedRequests: 'withFailedRequests',
  frustration: 'withFrustration',
} as const;

const CLEAR_FRUSTRATION = {
  withFrustration: undefined,
  frustrationTarget: undefined,
  frustrationPage: undefined,
};

const LOADING_MESSAGE = i18n.translate('xpack.digitalExperience.sessions.loadingMessage', {
  defaultMessage: 'Loading sessions',
});

const statusLoadingPrompt = (
  <EuiEmptyPrompt
    data-test-subj="digitalExperienceSessionsStatusLoading"
    icon={<EuiLoadingLogo logo="logoObservability" size="xl" />}
    title={<h2>{LOADING_MESSAGE}</h2>}
  />
);

const noSessionsPrompt = (
  <EuiEmptyPrompt
    data-test-subj="digitalExperienceSessionsEmpty"
    iconType="users"
    titleSize="s"
    title={
      <h2>
        {i18n.translate('xpack.digitalExperience.sessions.emptyTitle', {
          defaultMessage: 'No sessions in this time range',
        })}
      </h2>
    }
    body={
      <p>
        <FormattedMessage
          id="xpack.digitalExperience.sessions.emptyDescription"
          defaultMessage="Sessions show up a few minutes after {edotBrowser} sends data with a {sessionId}. Try a longer time range, or check that the application is instrumented."
          values={{
            edotBrowser: (
              <EuiLink
                data-test-subj="digitalExperienceSessionsDocsLink"
                {...getEbtProps({
                  action: EBT_CLICK_ACTIONS.ADD_DATA,
                  element: SESSIONS_EBT_ELEMENTS.DOCS_LINK,
                })}
                href={EDOT_BROWSER_DOCS_URL}
                target="_blank"
                external
              >
                {i18n.translate('xpack.digitalExperience.sessions.emptyDocsLinkLabel', {
                  defaultMessage: 'EDOT Browser',
                })}
              </EuiLink>
            ),
            sessionId: <EuiCode>{SESSION_ID_FIELD}</EuiCode>,
          }}
        />
      </p>
    }
  />
);

/** The sessions index is being built after setup or an update, so it may still be empty. */
const rebuildingPrompt = (
  <EuiEmptyPrompt
    data-test-subj="digitalExperienceSessionsRebuilding"
    icon={<EuiLoadingLogo logo="logoObservability" size="xl" />}
    titleSize="s"
    title={
      <h2>
        {i18n.translate('xpack.digitalExperience.sessions.rebuildingTitle', {
          defaultMessage: 'Building sessions',
        })}
      </h2>
    }
    body={
      <p>
        {i18n.translate('xpack.digitalExperience.sessions.rebuildingDescription', {
          defaultMessage:
            'Sessions are being built from up to {days} days of data. This can take a while; they show up here as they are built.',
          values: { days: SESSIONS_LOOKBACK_DAYS },
        })}
      </p>
    }
  />
);

const NoMatchingSessionsPrompt = ({ onClear }: { onClear: () => void }) => (
  <EuiEmptyPrompt
    data-test-subj="digitalExperienceSessionsNoMatches"
    iconType="magnify"
    titleSize="s"
    title={
      <h2>
        {i18n.translate('xpack.digitalExperience.sessions.noMatchesTitle', {
          defaultMessage: 'No sessions match your search and filters',
        })}
      </h2>
    }
    actions={
      <EuiButton
        data-test-subj="digitalExperienceSessionsNoMatchesClear"
        {...getEbtProps({
          action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CLEAR_FILTERS,
          element: SESSIONS_EBT_ELEMENTS.CLEAR_FILTERS,
        })}
        onClick={onClear}
      >
        {i18n.translate('xpack.digitalExperience.sessions.noMatchesClearButtonLabel', {
          defaultMessage: 'Clear filters',
        })}
      </EuiButton>
    }
  />
);

/** How far before the present a range may end and still count as reaching it, as `now` is read per render. */
const RANGE_ENDS_NOW_TOLERANCE_MS = 60_000;

function SessionsList({
  serviceName,
  source,
  status,
  onRefreshStatus,
}: {
  serviceName: string;
  source: ApplicationSource;
  status: SessionsStatus;
  onRefreshStatus: () => void;
}) {
  const { rebuilding, lastWriteAt } = status;
  const formatters = useFormatters();
  const { application } = useKibanaServices();
  const { timeRange, setTimeRange } = useTimeRange();
  const { environment } = useEnvironment();
  const { state, update, setSearch, clearFilters, hasActiveFilters } = useSessionsListQuery();
  const { query } = useDigitalExperienceParams('/{serviceName}/sessions');
  const { sessionHref } = useApplicationLinks(serviceName, source);
  // The list's state goes along to the session, so its Sessions breadcrumb leads back to it.
  const sessionsQuery = pickSessionsListQuery(query);
  const toSessionHref = (sessionId: string, focus?: SessionDetailFocus) =>
    sessionHref(sessionId, sessionsQuery, focus);
  const { visibleColumns, setVisibleColumns } = useVisibleColumns({
    storageKey: hiddenColumnsStorageKey(serviceName),
    columnIds: SESSIONS_OPTIONAL_COLUMN_IDS,
    hiddenByDefault: SESSIONS_HIDDEN_BY_DEFAULT,
  });

  // A new time range or environment lists other sessions, so a later page may not exist anymore:
  // start over. Not when Back or Forward (a POP) restores them, as that URL's page goes with it.
  const history = useHistory();
  const previousScope = useRef({ timeRange, environment });
  useEffect(() => {
    const previous = previousScope.current;
    if (previous.timeRange === timeRange && previous.environment === environment) {
      return;
    }
    previousScope.current = { timeRange, environment };
    if (state.page > 0 && history.action !== 'POP') {
      update({ page: undefined }, true);
    }
  }, [timeRange, environment, state.page, update, history]);

  // Paging and sorting must keep the same absolute window as the chart.
  const [refreshId, refreshSessions] = useReducer((id: number) => id + 1, 0);
  const scope = useEqualValue({
    serviceName,
    environment,
    timeRange,
    filters: omit(state, ['sortField', 'sortDirection', 'page', 'perPage']),
    refreshId,
  });
  const dateRange = useMemo(
    () => getDateISORange({ from: scope.timeRange.rangeFrom, to: scope.timeRange.rangeTo }),
    [scope]
  );
  const {
    value: response,
    loading,
    error,
    refresh: retryList,
  } = useSessionsList({ serviceName, state, dateRange });
  // The T the list rated its sessions with, so the rule the popovers explain is the one applied.
  const apdexThreshold = response?.apdexThreshold;
  const selectedIssues = ISSUE_TILES.filter((tile) => state[ISSUE_PARAMS[tile]]);
  const [isChartCollapsed = false, setChartCollapsed] = useLocalStorage<boolean>(
    CHART_COLLAPSED_STORAGE_KEY,
    false
  );
  const {
    value: histogram,
    loading: histogramLoading,
    error: histogramError,
    refresh: retryHistogram,
  } = useSessionsHistogram({
    serviceName,
    filters: scope.filters,
    dateRange,
    isEnabled: !isChartCollapsed,
  });
  // When the list was last read, which is how fresh what it shows is.
  const [updatedAt, setUpdatedAt] = useState<number>();
  useEffect(() => {
    if (response) {
      setUpdatedAt(Date.now());
    }
  }, [response]);
  // The range before the chart was zoomed in, to go back to.
  const [zoom, setZoom] = useState<{ before: TimeRange; zoomed: TimeRange }>();
  const isZoomed =
    zoom !== undefined &&
    zoom.zoomed.rangeFrom === timeRange.rangeFrom &&
    zoom.zoomed.rangeTo === timeRange.rangeTo;
  const zoomIn = useCallback(
    (zoomed: TimeRange) => {
      setZoom((current) => ({
        before:
          current &&
          current.zoomed.rangeFrom === timeRange.rangeFrom &&
          current.zoomed.rangeTo === timeRange.rangeTo
            ? current.before
            : timeRange,
        zoomed,
      }));
      setTimeRange(zoomed);
    },
    [timeRange, setTimeRange]
  );
  const toggleIssue = (tile: IssueTile) => {
    const key = ISSUE_PARAMS[tile];
    update(
      tile === 'frustration' && state.withFrustration
        ? CLEAR_FRUSTRATION
        : { [key]: state[key] ? undefined : 'true' }
    );
  };
  // Every run that wrote sessions, and the end of a rebuild, has sessions the list was fetched
  // without: show them as they are built rather than once it is done. A run that wrote none, which
  // is most of them while an application has no data, does not fetch the list.
  const listed = useRef({ rebuilding, lastWriteAt });
  useEffect(() => {
    const previous = listed.current;
    listed.current = { rebuilding, lastWriteAt };
    if (previous.lastWriteAt !== lastWriteAt || (previous.rebuilding && !rebuilding)) {
      refreshSessions();
    }
  }, [rebuilding, lastWriteAt, refreshSessions]);
  // The Overview's filters the list has no facet for, which stay in the URL for the way back.
  const { filters: overviewFilters } = useOverviewFilters();
  // Nothing has been fetched before the first request starts.
  const isLoading = loading || (!response && !error);

  // The first sessions of a cluster show up when the summaries reach the first events, which is
  // the wait the user is looking at after setting up: while the list is empty, check for them now
  // and then. The list is fetched again by the effect above once a run wrote sessions, so a check
  // costs one cheap request, and the list is never fetched twice for one run. Only until the first
  // session is written, as `lastWriteAt` is of every application and says nothing of this one
  // after that, and only while sessions can still be built and the range reaches the present.
  // A list with sessions is left as it is, so rows never move under the reader.
  const canGainSessions =
    status.installed &&
    !status.disabled &&
    status.health === 'healthy' &&
    lastWriteAt === null &&
    response?.total === 0 &&
    // Empty-list polling follows the live picker even after the fetched window ages.
    Date.parse(getDateISORange({ from: timeRange.rangeFrom, to: timeRange.rangeTo }).endDate) >=
      Date.now() - RANGE_ENDS_NOW_TOLERANCE_MS;
  const checkForSessions = useCheckForSessions(onRefreshStatus);
  const { restart: restartEmptyCheck } = useEmptyListCheck({
    isEmpty: canGainSessions && !isLoading && !error && !hasActiveFilters && !rebuilding,
    hasRows: (response?.total ?? 0) > 0,
    onCheck: checkForSessions,
  });
  // A refresh the user asks for checks the status too, so a finished rebuild shows without
  // reloading, and starts the checks of an empty list over.
  const refreshAll = useCallback(() => {
    refreshSessions();
    onRefreshStatus();
    restartEmptyCheck();
  }, [refreshSessions, onRefreshStatus, restartEmptyCheck]);

  const getNoItemsMessage = () => {
    if (isLoading) {
      return LOADING_MESSAGE;
    }
    if (error) {
      return (
        <LoadErrorPrompt
          data-test-subj="digitalExperienceSessionsError"
          retryDataTestSubj="digitalExperienceSessionsRetry"
          retryEbtElement={SESSIONS_EBT_ELEMENTS.RETRY}
          title={i18n.translate('xpack.digitalExperience.sessions.loadErrorTitle', {
            defaultMessage: 'Could not load the sessions',
          })}
          error={error}
          onRetry={retryList}
        />
      );
    }
    if (hasActiveFilters) {
      return <NoMatchingSessionsPrompt onClear={clearFilters} />;
    }
    return rebuilding ? rebuildingPrompt : noSessionsPrompt;
  };

  return (
    <>
      <SessionsFilters
        serviceName={serviceName}
        state={state}
        response={response}
        hasActiveFilters={hasActiveFilters}
        isLoading={isLoading}
        formatters={formatters}
        apdexThreshold={apdexThreshold}
        onChange={update}
        onSearch={setSearch}
        onClear={clearFilters}
        onRefresh={refreshAll}
        actions={
          isZoomed &&
          zoom && (
            <EuiButtonEmpty
              size="s"
              data-test-subj="digitalExperienceSessionsClearZoom"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CLEAR_CHART_ZOOM,
                element: SESSIONS_EBT_ELEMENTS.CLEAR_ZOOM,
              })}
              onClick={() => {
                setTimeRange(zoom.before);
                setZoom(undefined);
              }}
            >
              {i18n.translate('xpack.digitalExperience.sessions.clearZoomButtonLabel', {
                defaultMessage: 'Clear zoom',
              })}
            </EuiButtonEmpty>
          )
        }
      />
      <UnappliedFiltersNote
        tab={SESSIONS_TAB_LABEL}
        filters={overviewFilters}
        appliedFilters={[]}
        reason={UNAPPLIED_FILTERS_REASON}
        data-test-subj="digitalExperienceSessionsUnappliedFiltersNote"
      />
      <EuiSpacer size="m" />
      <SessionsRetentionErrorCallout status={status} />
      <SessionsRetentionCallout
        retentionDays={status.retentionDays}
        rangeStart={Date.parse(dateRange.startDate)}
        formatters={formatters}
      />
      <SessionsKpis
        kpis={response?.kpis}
        selected={selectedIssues}
        matching={response?.total}
        isLoading={isLoading}
        formatters={formatters}
        onSelect={toggleIssue}
        onClear={() =>
          update({ withJsErrors: undefined, withFailedRequests: undefined, ...CLEAR_FRUSTRATION })
        }
      />
      <EuiSpacer size="s" />
      <SessionsHistogram
        histogram={histogram}
        selected={selectedIssues}
        isLoading={histogramLoading}
        error={histogramError}
        onRetry={retryHistogram}
        isCollapsed={isChartCollapsed}
        onToggle={() => setChartCollapsed(!isChartCollapsed)}
        onTimeRangeSelect={zoomIn}
      />
      <EuiSpacer size="s" />
      <SessionsUpdatedAt updatedAt={updatedAt} timeZone={formatters.timeZone} />
      <EuiSpacer size="s" />
      <SessionsTable
        sessions={response?.sessions ?? []}
        total={response?.total ?? 0}
        state={state}
        isLoading={isLoading}
        noItemsMessage={getNoItemsMessage()}
        formatters={formatters}
        apdexThreshold={apdexThreshold}
        sessionHref={toSessionHref}
        onOpenSession={(href) => application.navigateToUrl(href)}
        visibleColumns={visibleColumns}
        onVisibleColumnsChange={setVisibleColumns}
        onChange={update}
      />
    </>
  );
}

/**
 * The Sessions tab of an application: sets sessions up when they aren't yet, flags when they need
 * attention, and lists the application's sessions.
 */
const SESSIONS_TAB_LABEL = i18n.translate('xpack.digitalExperience.sessions.tabLabel', {
  defaultMessage: 'Sessions',
});

const UNAPPLIED_FILTERS_REASON = i18n.translate(
  'xpack.digitalExperience.sessions.unappliedFiltersReason',
  {
    defaultMessage:
      'the list filters by its own facets: use Entry page for the page a session started on. The selection applies again on the Overview.',
  }
);

export function SessionsTab({
  serviceName,
  source,
  onOpenSettings,
}: {
  serviceName: string;
  source: ApplicationSource;
  /** Opens the session summaries settings, for users who manage sessions in every space. */
  onOpenSettings?: () => void;
}) {
  const { status, error, refresh, refreshIfIdle, enable, enabling, enableError } =
    useSessionsStatus();
  // Sessions this cluster doesn't build can still be read from the remote clusters that do.
  const { clusters: remoteStatus, isLoading: isRemoteStatusLoading } =
    useRemoteClustersStatusState();
  const clustersWithSummaries = useClustersWithSummaries(remoteStatus);
  // Under cross-project search the linked projects' summaries are read by routing, and there is no
  // list of clusters to ask which have them: the list can't be told empty before it is read.
  const { isCrossProjectSearch, isLoading: isIndicesLoading } = useIndices();
  const readsOtherSummaries = clustersWithSummaries.length > 0 || isCrossProjectSearch;
  const canManage = status?.canManage === true;
  const enableProps = {
    canEnable: status?.canEnable === true,
    canManage,
    onEnable: enable,
    enabling,
    enableError,
  };

  // A failed background refresh keeps the last status.
  if (error && !status) {
    return (
      <LoadErrorPrompt
        data-test-subj="digitalExperienceSessionsStatusError"
        retryDataTestSubj="digitalExperienceSessionsStatusRetry"
        retryEbtElement={SESSIONS_EBT_ELEMENTS.RETRY}
        title={i18n.translate('xpack.digitalExperience.sessions.statusErrorTitle', {
          defaultMessage: 'Could not check whether sessions are set up',
        })}
        error={error}
        onRetry={refresh}
      />
    );
  }
  if (!status) {
    return statusLoadingPrompt;
  }
  // Not the prompt for a moment while the remote clusters' status is on its way.
  if (!status.installed && !readsOtherSummaries && (isRemoteStatusLoading || isIndicesLoading)) {
    return statusLoadingPrompt;
  }
  if (!status.installed && !readsOtherSummaries) {
    return <EnableSessionsPrompt {...enableProps} setUpBlocker={status.setUpBlocker} />;
  }
  return (
    <>
      {/* Clears the page header's tabs. */}
      <EuiSpacer size="m" />
      {status.installed ? (
        <SessionsStatusCallout status={status} {...enableProps} onOpenSettings={onOpenSettings} />
      ) : (
        <KbnInfoCallout
          data-test-subj="digitalExperienceSessionsRemoteOnly"
          size="s"
          title={
            isCrossProjectSearch
              ? i18n.translate('xpack.digitalExperience.sessions.linkedProjectsOnlyTitle', {
                  defaultMessage: 'This project builds no sessions of its own',
                })
              : i18n.translate('xpack.digitalExperience.sessions.remoteOnlyTitle', {
                  defaultMessage: 'This cluster builds no sessions of its own',
                })
          }
          text={
            isCrossProjectSearch
              ? i18n.translate('xpack.digitalExperience.sessions.linkedProjectsOnlyText', {
                  defaultMessage: 'Showing the sessions of the linked projects.',
                })
              : i18n.translate('xpack.digitalExperience.sessions.remoteOnlyText', {
                  defaultMessage:
                    'Showing the sessions of {count, plural, one {the remote cluster} other {the remote clusters}} {clusters}.',
                  values: {
                    count: clustersWithSummaries.length,
                    clusters: clustersWithSummaries.join(', '),
                  },
                })
          }
          actionProps={
            enableProps.canEnable
              ? {
                  primary: {
                    children: i18n.translate('xpack.digitalExperience.sessions.remoteOnlyEnable', {
                      defaultMessage: 'Turn on sessions here',
                    }),
                    isLoading: enabling,
                    onClick: enable,
                    'data-test-subj': 'digitalExperienceSessionsRemoteOnlyEnable',
                    ...getEbtProps({
                      action: DIGITAL_EXPERIENCE_EBT_ACTIONS.ENABLE_SESSIONS,
                      element: SESSIONS_EBT_ELEMENTS.ENABLE,
                    }),
                  },
                }
              : undefined
          }
        />
      )}
      {!status.installed && enableError && <EnableError error={enableError} />}
      <SessionsList
        serviceName={serviceName}
        source={source}
        status={status}
        onRefreshStatus={refreshIfIdle}
      />
    </>
  );
}
