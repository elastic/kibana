/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { useHistory, useLocation } from 'react-router-dom';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiCallOut,
  EuiFieldSearch,
  EuiFilterGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSpacer,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { usePageReady } from '@kbn/ebt-tools/react';
import { i18n } from '@kbn/i18n';
import { useDebouncedValue } from '@kbn/react-hooks';
import { useQueryClient } from '@kbn/react-query';
import type { Severity } from '@kbn/nightshift-investigations-plugin/common';
import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import { SEVERITY_OPTIONS } from '@kbn/significant-events-schema';
import { useKibana } from '../../hooks/use_kibana';
import { isHttpNotFoundError } from '../../common/http_error';
import {
  INVESTIGATION_VIEW_SOURCES,
  reportNightshiftHomepageViewed,
  reportNightshiftInvestigationsSearched,
  reportNightshiftInvestigationViewed,
  type InvestigationViewSource,
} from '../../common/ebt_events';
import { RETRY_BUTTON_LABEL } from '../../common/messages';
import { NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY } from '../../data/investigations/use_fetch_investigations';
import { useInvestigationSections } from '../../data/investigations/use_investigation_sections';
import {
  InvestigationList,
  type InvestigationListHandle,
} from '../../components/entities/investigation/investigation_list';
import { isInvestigationSectionVisible } from '../../components/entities/investigation/investigation_section';
import { InvestigationSeverityTiles } from '../../components/entities/investigation/investigation_severity_tiles';
import { NightshiftTimeRangePicker } from '../../components/ui/time_range_picker';
import { useInAppClick } from '../../components/ui/service_link';
import { NO_TEAM_VALUE, TeamFilter } from '../../components/ui/team_filter';
import { useTeams } from '../../data/ownership/use_ownership';
import { useFlyoutShareUrlCustomAction } from '../../components/ui/flyout_share_url_button';
import {
  buildNightshiftInvestigationFlyoutShareUrl,
  clearNightshiftInvestigationIdParam,
  getNightshiftInvestigationIdFromSearch,
  getNightshiftSearchQueryFromSearch,
  getNightshiftSeverityFromSearch,
  getNightshiftServicesFromSearch,
  getNightshiftTeamsFromSearch,
  setNightshiftInvestigationIdParam,
  setNightshiftSearchQueryParam,
  setNightshiftSeverityParam,
  setNightshiftServicesParam,
  setNightshiftTeamsParam,
} from '../../common/url_params';
import { DetectionSetupBanner } from './detection_setup_banner';
import { countThingsToConfirm, readRememberedTeam, writeRememberedTeam } from './home_team';
import { teamPath } from '../../common/ownership_urls';
import { NightshiftHeader } from './header';
import { useDetectionSetupBanner } from './use_detection_setup_banner';
import { useInvestigationsTimeRange } from './use_investigations_time_range';
import { HomeRecommendations } from './home_recommendations';
import { InvestigationServiceFilter } from '../investigations/investigation_filters';

function isSeverity(value: string | undefined): value is Severity {
  return SEVERITY_OPTIONS.some((severity) => severity === value);
}

const INVESTIGATIONS_SEARCH_DEBOUNCE_MS = 300;

/** Matches the shared investigations list API `query` max (`MAX_FILTER_TEXT_LENGTH`). */
const MAX_INVESTIGATIONS_SEARCH_LENGTH = 256;

/** Cap to the API max without leaving a lone UTF-16 surrogate. */
const truncateInvestigationsSearch = (value: string): string => {
  if (value.length <= MAX_INVESTIGATIONS_SEARCH_LENGTH) {
    return value;
  }
  let truncated = value.slice(0, MAX_INVESTIGATIONS_SEARCH_LENGTH);
  const lastCodeUnit = truncated.charCodeAt(truncated.length - 1);
  if (lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff) {
    truncated = truncated.slice(0, -1);
  }
  return truncated;
};

export function NightshiftApp({
  hideDetectionSetupBanner = false,
  onStartInvestigation,
  onCreateAutomation,
}: {
  hideDetectionSetupBanner?: boolean;
  /** Opens the start-investigation modal from the empty investigations prompt. */
  onStartInvestigation?: () => void;
  /** Opens the automations page from the empty investigations prompt. */
  onCreateAutomation?: () => void;
}): React.ReactElement {
  const { euiTheme } = useEuiTheme();
  const { analytics, application, nightshiftInvestigations, agenticInvestigations, agentBuilder } =
    useKibana().services;
  const history = useHistory();
  const { search } = useLocation();
  const sectionsRef = useRef<InvestigationListHandle>(null);
  const scrolledToSeverity = useRef<Severity | undefined>(undefined);
  // A click sets this for the navigation it triggers; anything else is a deep link.
  const investigationViewSource = useRef<InvestigationViewSource>(
    INVESTIGATION_VIEW_SOURCES.DEEP_LINK
  );
  const hasReportedHomepageView = useRef(false);
  const reportedSearchQuery = useRef<string | undefined>(undefined);

  // Read filter state from URL so it survives navigation and is shareable.
  const rawSearchQuery = useMemo(() => getNightshiftSearchQueryFromSearch(search), [search]);
  // In-length values keep raw text so spaces can be typed. Overlong shared `q=` values are
  // normalized once (trim, then surrogate-safe cap) so the input and the request agree.
  const searchQuery = useMemo(() => {
    if (rawSearchQuery == null) {
      return undefined;
    }
    if (rawSearchQuery.length > MAX_INVESTIGATIONS_SEARCH_LENGTH) {
      return truncateInvestigationsSearch(rawSearchQuery.trim()) || undefined;
    }
    return rawSearchQuery;
  }, [rawSearchQuery]);
  // The API rejects a whitespace-only query, so only the trimmed term filters.
  const trimmedSearchQuery = searchQuery?.trim() || undefined;
  const debouncedSearchQuery = useDebouncedValue(
    trimmedSearchQuery,
    INVESTIGATIONS_SEARCH_DEBOUNCE_MS
  );
  const rawSeverity = useMemo(() => getNightshiftSeverityFromSearch(search), [search]);
  const teamsParam = useMemo(() => getNightshiftTeamsFromSearch(search).join('\n'), [search]);
  const selectedTeams = useMemo(() => (teamsParam ? teamsParam.split('\n') : []), [teamsParam]);
  const servicesParam = useMemo(() => getNightshiftServicesFromSearch(search).join('\n'), [search]);
  const selectedServices = useMemo(
    () => (servicesParam ? servicesParam.split('\n') : []),
    [servicesParam]
  );
  // Home speaks about one team once a single team is picked.
  const selectedTeam =
    selectedTeams.length === 1 && selectedTeams[0] !== NO_TEAM_VALUE ? selectedTeams[0] : undefined;
  const { data: teamData } = useTeams();
  const selectedTeamRecord = teamData?.teams.find(({ slug }) => slug === selectedTeam);
  const selectedTeamName = selectedTeamRecord?.name ?? selectedTeam;
  const thingsToConfirm = countThingsToConfirm(selectedTeamRecord);
  const inAppClick = useInAppClick();
  const activeSeverity: Severity | undefined = useMemo(
    () => (isSeverity(rawSeverity) ? rawSeverity : undefined),
    [rawSeverity]
  );

  const { timeRange, updatedWindow, setTimeRange, refreshWindow } = useInvestigationsTimeRange();

  const {
    sections,
    severityCounts,
    unfilteredSeverityCounts,
    areSeverityCountsLoading,
    areUnfilteredSeverityCountsLoading,
    areSeverityCountsStale,
    hasSeverityCountsError,
    activeInvestigationCount,
    isInitialLoading,
    isOpenInitialLoading,
    isFetching,
    totalCount,
    openTotalCount,
    loadedCount,
    refetchAll,
  } = useInvestigationSections({
    query: debouncedSearchQuery,
    teams: selectedTeams.length ? selectedTeams : undefined,
    services: selectedServices.length ? selectedServices : undefined,
    updatedAfter: updatedWindow.updatedAfter,
    updatedBefore: updatedWindow.updatedBefore,
  });
  const queryClient = useQueryClient();

  // A tile scrolls to its section, so it is only actionable while the list is rendering that
  // section — which the list, not the count, decides.
  const scrollableSeverities = useMemo(
    () =>
      new Set(
        sections
          .filter(isInvestigationSectionVisible)
          .map(({ id }) => id)
          .filter(isSeverity)
      ),
    [sections]
  );

  // Mute chrome from the no-search baseline, not the filtered list — a search that zeros Medium
  // must keep Medium filled while Critical (never present) stays hollow.
  const presentSeverities = useMemo(
    () => new Set(SEVERITY_OPTIONS.filter((severity) => unfilteredSeverityCounts[severity] > 0)),
    [unfilteredSeverityCounts]
  );

  const needsYouCount =
    severityCounts.critical + severityCounts.high + severityCounts.medium + severityCounts.low;

  // Investigations are Agent Builder conversations listed by the agentic investigations API.
  const isInvestigationsAvailable =
    nightshiftInvestigations?.investigationsClient != null &&
    agenticInvestigations != null &&
    agentBuilder != null;

  const selectedInvestigationId = useMemo(
    () => getNightshiftInvestigationIdFromSearch(search),
    [search]
  );

  // The detection setup banner's "Configure detection" button; the header's "Show all events"
  // link is gone, the detections page stays reachable from here and from the header's Detections.
  const detectionsHref = application.getUrlForApp(NIGHTSHIFT_APP_ID, {
    path: '/detections/events',
  });
  const detectionSetupBanner = useDetectionSetupBanner({
    suppressed: hideDetectionSetupBanner,
  });

  const handleInvestigationClick = useCallback(
    (investigation: InvestigationSummary) => {
      investigationViewSource.current = INVESTIGATION_VIEW_SOURCES.CLICK;
      const params = new URLSearchParams(history.location.search);
      setNightshiftInvestigationIdParam(params, investigation.id);
      history.replace({ search: params.toString() });
    },
    [history]
  );

  const handleFlyoutClose = useCallback(() => {
    const params = new URLSearchParams(history.location.search);
    clearNightshiftInvestigationIdParam(params);
    history.replace({ search: params.toString() });
  }, [history]);

  const getInvestigationShareUrl = useCallback(
    () =>
      selectedInvestigationId
        ? buildNightshiftInvestigationFlyoutShareUrl(selectedInvestigationId)
        : window.location.href,
    [selectedInvestigationId]
  );
  const shareInvestigationAction = useFlyoutShareUrlCustomAction(getInvestigationShareUrl);

  // `?investigationId=` (also what the investigation locator builds) opens the investigation's
  // Agent Builder conversation details flyout; the id is the conversation id.
  useEffect(() => {
    if (!selectedInvestigationId || !agentBuilder) {
      return;
    }
    let closeFlyout: (() => void) | undefined;
    let isCancelled = false;
    void agentBuilder
      .openConversationDetails({
        conversationId: selectedInvestigationId,
        trailingActions: [shareInvestigationAction],
        onConversationUpdated: () =>
          queryClient.invalidateQueries({ queryKey: NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY }),
        // Closed by the user, not replaced by another selection or unmounted.
        onClose: () => {
          if (!isCancelled) {
            handleFlyoutClose();
          }
        },
      })
      .then((close) => {
        if (isCancelled) {
          close();
        } else {
          closeFlyout = close;
        }
      });
    return () => {
      isCancelled = true;
      closeFlyout?.();
    };
  }, [
    agentBuilder,
    handleFlyoutClose,
    queryClient,
    selectedInvestigationId,
    shareInvestigationAction,
  ]);

  const handleSearchChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const params = new URLSearchParams(history.location.search);
      setNightshiftSearchQueryParam(params, truncateInvestigationsSearch(e.target.value));
      history.replace({ search: params.toString() });
    },
    [history]
  );

  const handleTeamsChange = useCallback(
    (teams: string[]) => {
      // The last single team is remembered; clearing the filter forgets it.
      if (teams.length === 0) {
        writeRememberedTeam(undefined);
      } else if (teams.length === 1 && teams[0] !== NO_TEAM_VALUE) {
        writeRememberedTeam(teams[0]);
      }
      const params = new URLSearchParams(history.location.search);
      setNightshiftTeamsParam(params, teams);
      history.replace({ search: params.toString() });
    },
    [history]
  );

  const handleServicesChange = useCallback(
    (services: string[]) => {
      const params = new URLSearchParams(history.location.search);
      setNightshiftServicesParam(params, services);
      history.replace({ search: params.toString() });
    },
    [history]
  );

  // Coming back to Home brings back the team picked last time, unless the link names one.
  const hasRestoredTeam = useRef(false);
  useEffect(() => {
    if (hasRestoredTeam.current) {
      return;
    }
    hasRestoredTeam.current = true;
    const remembered = readRememberedTeam();
    if (remembered && getNightshiftTeamsFromSearch(history.location.search).length === 0) {
      const params = new URLSearchParams(history.location.search);
      setNightshiftTeamsParam(params, [remembered]);
      history.replace({ search: params.toString() });
    }
  }, [history]);

  const handleSeverityClick = useCallback(
    (severity: Severity) => {
      const params = new URLSearchParams(history.location.search);
      setNightshiftSeverityParam(params, severity);
      history.replace({ search: params.toString() });
      if (sectionsRef.current?.scrollToSeverity(severity)) {
        scrolledToSeverity.current = severity;
      }
    },
    [history]
  );

  // A deep link can name a tier the list is not rendering yet, so the jump counts as done only
  // once it lands, and is retried as sections appear. Keying on the severity rather than a flag
  // lets a later `?severity=` in the same mounted app scroll too.
  useEffect(() => {
    if (!activeSeverity || scrolledToSeverity.current === activeSeverity) {
      return;
    }
    if (sectionsRef.current?.scrollToSeverity(activeSeverity)) {
      scrolledToSeverity.current = activeSeverity;
    }
  }, [activeSeverity, scrollableSeverities]);

  // Only treat a load failure as fatal when there is nothing to show; a failed
  // background refetch that still has cached data degrades to a non-blocking warning.
  const allFailed =
    !isInitialLoading &&
    sections.every((section) => section.error && section.investigations.length === 0);
  const loadedInvestigations = useMemo(
    () => sections.flatMap((section) => section.investigations),
    [sections]
  );
  const openUnratedCount = useMemo(
    () =>
      sections
        .filter((section) => section.id !== 'closed')
        .flatMap((section) => section.investigations)
        .filter(({ metadata }) => metadata.severity === undefined).length,
    [sections]
  );
  // Read by effects that must not re-run when the list refetches.
  const loadedInvestigationsRef = useRef(loadedInvestigations);
  loadedInvestigationsRef.current = loadedInvestigations;
  const openUnratedCountRef = useRef(openUnratedCount);
  openUnratedCountRef.current = openUnratedCount;

  // The landing page is "viewed" once its first load lands, with what it then shows.
  useEffect(() => {
    // The counts come from their own query: reporting before it settles would report zeros.
    if (
      hasReportedHomepageView.current ||
      isInitialLoading ||
      areSeverityCountsLoading ||
      allFailed
    ) {
      return;
    }
    hasReportedHomepageView.current = true;
    reportNightshiftHomepageViewed(analytics, {
      investigationCount: loadedCount,
      severityCounts,
      unratedCount: openUnratedCountRef.current,
    });
  }, [
    allFailed,
    analytics,
    areSeverityCountsLoading,
    isInitialLoading,
    loadedCount,
    severityCounts,
  ]);

  // Clicks cannot carry an id, and a deep link is not a click: report the view itself so both
  // paths join to the investigation they opened. Severity and status need the loaded list, so
  // this waits for the first load.
  useEffect(() => {
    if (!selectedInvestigationId || isInitialLoading) {
      return;
    }
    const source = investigationViewSource.current;
    investigationViewSource.current = INVESTIGATION_VIEW_SOURCES.DEEP_LINK;
    reportNightshiftInvestigationViewed(analytics, {
      investigationId: selectedInvestigationId,
      source,
      investigation: loadedInvestigationsRef.current.find(
        ({ id }) => id === selectedInvestigationId
      ),
    });
  }, [analytics, isInitialLoading, selectedInvestigationId]);

  // Searching is typing, not clicking. Reported once every section has settled for the debounced
  // term without an unloadable error, so a failed section is not reported as a partial count.
  // The term itself is never reported.
  const hasUnloadableSection = sections.some(
    (section) => section.error != null && section.investigations.length === 0
  );
  useEffect(() => {
    const query = debouncedSearchQuery;
    if (!query) {
      reportedSearchQuery.current = undefined;
      return;
    }
    if (reportedSearchQuery.current === query) {
      return;
    }
    reportedSearchQuery.current = undefined;
    if (isFetching || hasUnloadableSection) {
      return;
    }
    reportedSearchQuery.current = query;
    reportNightshiftInvestigationsSearched(analytics, {
      queryLength: query.length,
      resultCount: totalCount,
    });
  }, [analytics, debouncedSearchQuery, hasUnloadableSection, isFetching, totalCount]);

  usePageReady({
    isReady: !isInitialLoading && !allFailed,
    isRefreshing: isFetching && !isInitialLoading,
    customMetrics: {
      key1: 'investigation_count',
      value1: loadedCount,
      key2: 'investigation_total',
      value2: openTotalCount,
      key3: 'active_investigation_count',
      value3: loadedInvestigations.filter(({ in_progress: inProgress }) => inProgress).length,
      key4: 'unrated_investigation_count',
      value4: openUnratedCount,
    },
    meta: {
      description: '[ttfmp_nightshift] The nightshift landing page has loaded investigations.',
    },
  });

  if (!isInvestigationsAvailable) {
    return (
      <EuiCallOut
        announceOnMount
        color="warning"
        iconType="warning"
        css={css`
          margin-top: ${euiTheme.size.l};
        `}
        title={i18n.translate('xpack.nightshift.investigations.unavailableTitle', {
          defaultMessage: 'Investigations are not available in this deployment',
        })}
      />
    );
  }

  const isHeaderLoading =
    isOpenInitialLoading || (activeInvestigationCount === 0 && areSeverityCountsLoading);
  // With a team picked, the heading is about that team's investigations.
  const teamTitle =
    selectedTeamName && !isHeaderLoading && !hasSeverityCountsError
      ? i18n.translate('xpack.nightshift.investigations.teamNeedsYouTitle', {
          defaultMessage:
            '{team}: {needsYouCount, plural, =0 {nothing needs you} one {# investigation needs you} other {# investigations need you}}',
          values: { team: selectedTeamName, needsYouCount },
        })
      : undefined;
  // Review opens the team's page, whose "To confirm" block lists each item.
  const reviewHref = application.getUrlForApp(NIGHTSHIFT_APP_ID, {
    path: teamPath(selectedTeam ?? ''),
  });

  const fatalError = sections.find((section) => section.error)?.error ?? null;
  // 404 means the investigations API is missing on this deployment.
  if (allFailed && isHttpNotFoundError(fatalError)) {
    return (
      <EuiCallOut
        announceOnMount
        color="warning"
        iconType="warning"
        css={css`
          margin-top: ${euiTheme.size.l};
        `}
        title={i18n.translate('xpack.nightshift.investigations.unavailableTitle', {
          defaultMessage: 'Investigations are not available in this deployment',
        })}
      />
    );
  }

  return (
    <EuiFlexGroup
      direction="column"
      gutterSize="none"
      responsive={false}
      css={css`
        box-sizing: border-box;
        margin-top: ${euiTheme.size.l};
        padding-bottom: calc(${euiTheme.size.xxl} * 1.5);
      `}
    >
      <NightshiftHeader
        isLoading={isHeaderLoading}
        title={teamTitle}
        hasSeverityCountsError={hasSeverityCountsError}
        activeInvestigationCount={activeInvestigationCount}
        needsYouCount={needsYouCount}
        severityCounts={severityCounts}
      />

      {selectedTeamName && thingsToConfirm > 0 && (
        <EuiFlexGroup
          alignItems="center"
          gutterSize="s"
          responsive={false}
          data-test-subj="nightshiftHomeThingsToConfirm"
        >
          <EuiFlexItem grow={false}>
            <EuiText size="s" color="subdued">
              {i18n.translate('xpack.nightshift.investigations.thingsToConfirm', {
                defaultMessage:
                  '{count, plural, one {# thing} other {# things}} to confirm for {team}',
                values: { count: thingsToConfirm, team: selectedTeamName },
              })}
            </EuiText>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="xs"
              href={reviewHref}
              onClick={inAppClick(reviewHref)}
              data-test-subj="nightshiftHomeThingsToConfirmReview"
            >
              {i18n.translate('xpack.nightshift.investigations.thingsToConfirmReview', {
                defaultMessage: 'Review',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
        </EuiFlexGroup>
      )}

      <EuiSpacer size="l" />

      {detectionSetupBanner.isVisible && (
        <>
          <DetectionSetupBanner
            detectionsHref={detectionsHref}
            onDismiss={detectionSetupBanner.dismiss}
          />
          <EuiSpacer size="l" />
        </>
      )}

      {/* Always show search + time range (including refresh) so an empty list stays recoverable. */}
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
        <EuiFlexItem grow>
          <EuiFieldSearch
            data-test-subj="nightshiftInvestigationsSearchInput"
            placeholder={i18n.translate('xpack.nightshift.investigations.searchPlaceholder', {
              defaultMessage: 'Search',
            })}
            value={searchQuery ?? ''}
            onChange={handleSearchChange}
            maxLength={MAX_INVESTIGATIONS_SEARCH_LENGTH}
            isClearable
            fullWidth
            compressed
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFilterGroup compressed>
            <TeamFilter
              selected={selectedTeams}
              onChange={handleTeamsChange}
              testSubject="nightshiftHomeTeam"
            />
          </EuiFilterGroup>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFilterGroup compressed>
            <InvestigationServiceFilter
              selected={selectedServices}
              onChange={handleServicesChange}
              testSubject="nightshiftHomeService"
            />
          </EuiFilterGroup>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <NightshiftTimeRangePicker
            start={timeRange.from}
            end={timeRange.to}
            onChange={({ start, end }) => setTimeRange({ from: start, to: end })}
            showRefreshButton
            onRefresh={refreshWindow}
            data-test-subj="nightshiftInvestigationsTimeRangePicker"
          />
        </EuiFlexItem>
      </EuiFlexGroup>

      <EuiSpacer size="l" />

      {allFailed ? (
        <LoadingErrorCallout onRetry={refetchAll} />
      ) : (
        <div
          css={css`
            position: relative;
          `}
        >
          <InvestigationSeverityTiles
            severityCounts={severityCounts}
            presentSeverities={presentSeverities}
            scrollableSeverities={scrollableSeverities}
            // The counts are their own query. Until they land (or are replaced after a filter
            // change) a number would be a default 0 or the previous filter's, contradicting the
            // rows below, so all four tiles show a skeleton and reveal together.
            isLoading={
              isOpenInitialLoading ||
              areSeverityCountsLoading ||
              areSeverityCountsStale ||
              areUnfilteredSeverityCountsLoading
            }
            onSeverityClick={handleSeverityClick}
          />

          <EuiSpacer size="l" />

          <InvestigationList
            ref={sectionsRef}
            sections={sections}
            selectedInvestigationId={selectedInvestigationId}
            onInvestigationClick={handleInvestigationClick}
            onStartInvestigation={onStartInvestigation}
            onCreateAutomation={onCreateAutomation}
            hasActiveSearch={Boolean(trimmedSearchQuery)}
          />
        </div>
      )}

      <EuiSpacer size="xl" />
      <HomeRecommendations />
    </EuiFlexGroup>
  );
}

function LoadingErrorCallout({ onRetry }: { onRetry: () => void }): React.ReactElement {
  const { euiTheme } = useEuiTheme();

  return (
    <EuiCallOut
      announceOnMount
      color="danger"
      iconType="warning"
      title={i18n.translate('xpack.nightshift.investigations.loadingErrorTitle', {
        defaultMessage: 'Unable to load investigations',
      })}
      css={css`
        margin-top: ${euiTheme.size.l};
      `}
    >
      <EuiButton
        color="danger"
        data-test-subj="nightshiftLoadingErrorRetryButton"
        iconType="refresh"
        onClick={onRetry}
        size="s"
      >
        {RETRY_BUTTON_LABEL}
      </EuiButton>
    </EuiCallOut>
  );
}
