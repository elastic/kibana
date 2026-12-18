/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiButton,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingLogo,
  EuiPageSection,
  EuiPanel,
  EuiProgress,
  EuiSpacer,
  EuiText,
  EuiTitle,
  copyToClipboard,
  useEuiTheme,
} from '@elastic/eui';
import { AppHeader } from '@kbn/app-header';
import type { IHttpFetchError } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import { useAbortableAsync } from '@kbn/react-hooks';
import { KbnWarningCallout } from '@kbn/ui-callout';
import type { AppHeaderBadge, AppHeaderMetadataItems } from '@kbn/app-header';
import { DIGITAL_EXPERIENCE_FEATURE_ID } from '../../../common/feature';
import { indicesOfSession } from '../../../common/indices';
import type { SessionDetailResponse, SessionSummary as Session } from '../../../common/sessions';
import { useRouteBreadcrumb } from '../../breadcrumbs/use_route_breadcrumb';
import { LoadErrorPrompt } from '../../components/load_error_prompt';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, SESSIONS_EBT_ELEMENTS } from '../../ebt_constants';
import { useApiClient } from '../../hooks/use_api_client';
import { useApplicationLinks } from '../../hooks/use_application_links';
import { useDiscoverHref } from '../../hooks/use_discover_href';
import { usePersistedChoice } from '../../hooks/use_persisted_choice';
import { useDigitalExperienceParams } from '../../hooks/use_digital_experience_params';
import { useFormatters } from '../../hooks/use_formatters';
import { useIndices } from '../../hooks/use_indices';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { ANONYMOUS_USER, OPEN_IN_DISCOVER_LABEL, SESSIONS_LABEL } from '../../labels';
import { sessionSignals, shortSessionId, type SessionSignal } from '../../utils/describe_session';
import { formatSessionDuration } from '../../utils/format_session_duration';
import type { SessionDetailFocus } from '../../utils/session_detail_focus';
import { pickSessionsListQuery } from '../../utils/sessions_list_query';
import {
  HEADER_HEIGHT_VAR,
  JourneyToolbar,
  LAYOUT_HEADERS,
  TOOLBAR_HEIGHT_VAR,
} from './components/journey_toolbar';
import { SessionsFlyout } from './components/sessions_flyout';
import { SessionsRail } from './components/sessions_rail';
import { PageJourney } from './components/page_journey';
import { ReplayRecordingDetails, ReplayTrigger } from './components/replay_recording_details';
import { SessionReplay } from './components/session_replay';
import { SessionSummary } from './components/session_summary';
import { SessionWaterfall } from './components/session_waterfall';
import { TimelineLegend, pageColors } from './components/timeline_legend';
import { sessionEsqlQuery, sessionTimeRange } from './utils/session_discover';
import { toReplayMarkers } from './utils/replay_markers';
import { useElementHeight } from './hooks/use_element_height';
import { useIsStuck } from './hooks/use_is_stuck';
import { useStickyHeaderHeight } from './hooks/use_sticky_header_height';
import { useVisitDetails } from './hooks/use_visit_details';
import { useVisitMatches } from './hooks/use_visit_matches';
import {
  initialOpenVisits,
  issueVisitIndexes,
  scrollToEdge,
  stepIssue,
  VIRTUALIZE_ABOVE_VISITS,
} from './utils/journey_navigation';
import { layoutWaterfall } from './utils/session_timeline';
import { createVisibleRangeStore } from './utils/visible_range';
import { ACTIVITY_KINDS, type ActivityFilters } from './utils/visit_activity';

const BACK_TO_SESSIONS = i18n.translate(
  'xpack.digitalExperience.sessionDetail.backToSessionsButtonLabel',
  { defaultMessage: 'Back to sessions' }
);

const SESSION_ID_LABEL = i18n.translate('xpack.digitalExperience.sessionDetail.sessionIdLabel', {
  defaultMessage: 'Session ID',
});

const COPY_ID_LABEL = i18n.translate('xpack.digitalExperience.sessionDetail.copyIdLabel', {
  defaultMessage: 'Copy ID',
});

const USER_LABEL = i18n.translate('xpack.digitalExperience.sessionDetail.userLabel', {
  defaultMessage: 'User',
});

const STARTED_LABEL = i18n.translate('xpack.digitalExperience.sessionDetail.startedLabel', {
  defaultMessage: 'Started',
});

const SESSIONS_LIST_LABEL = i18n.translate(
  'xpack.digitalExperience.sessionDetail.sessionsListLabel',
  { defaultMessage: 'Sessions list' }
);

/**
 * Whether the sessions list shows in a flyout beside a session, kept across visits. Anything else
 * stored, e.g. from before the list was a flyout, shows it.
 */
const FLYOUT_STORAGE_KEY = 'digitalExperience.sessionDetail.rail';
const FLYOUT_CHOICES = ['flyout', 'hidden'] as const;

/** The signals of a session as the header writes them, which has room to spell them out. */
const badgeLabel = (signal: SessionSignal): string => {
  switch (signal.id) {
    case 'jsErrors':
      return i18n.translate('xpack.digitalExperience.sessionDetail.badges.jsErrors', {
        defaultMessage: '{count, plural, one {# JS error} other {# JS errors}}',
        values: { count: signal.count },
      });
    case 'failedRequests':
      return i18n.translate('xpack.digitalExperience.sessionDetail.badges.failedRequests', {
        defaultMessage: '{count, plural, one {# failed request} other {# failed requests}}',
        values: { count: signal.count },
      });
    case 'frustration':
      return i18n.translate('xpack.digitalExperience.sessionDetail.badges.frustration', {
        defaultMessage: '{count, plural, one {# frustration signal} other {# frustration signals}}',
        values: { count: signal.count },
      });
    case 'bounced':
      return i18n.translate('xpack.digitalExperience.sessionDetail.badges.bounced', {
        defaultMessage: 'Bounced',
      });
  }
};

const BADGE_TOOLTIPS: Partial<Record<SessionSignal['id'], string>> = {
  bounced: i18n.translate('xpack.digitalExperience.sessionDetail.badges.bouncedTooltip', {
    defaultMessage: 'The user left after viewing one page.',
  }),
};

/** What kind of session it is, at a glance: its errors, failed requests, bounce and environment. */
const sessionBadges = (session: Session): AppHeaderBadge[] => [
  // First, as the header shows the first few badges and folds the rest: where the session lives
  // is what a session of a remote cluster is opened for, before what happened in it.
  ...(session.cluster
    ? [
        {
          label: session.cluster,
          tooltip: i18n.translate('xpack.digitalExperience.sessionDetail.badges.clusterTooltip', {
            defaultMessage: 'The remote cluster this session lives on',
          }),
          color: 'hollow' as const,
          'data-test-subj': 'digitalExperienceSessionBadge-cluster',
        },
      ]
    : []),
  ...sessionSignals(session).map((signal) => ({
    label: badgeLabel(signal),
    tooltip: BADGE_TOOLTIPS[signal.id],
    color: signal.color,
    'data-test-subj': `digitalExperienceSessionBadge-${signal.id}`,
  })),
  ...(session.environment
    ? [
        {
          label: session.environment,
          tooltip: i18n.translate(
            'xpack.digitalExperience.sessionDetail.badges.environmentTooltip',
            { defaultMessage: 'Environment' }
          ),
          color: 'hollow' as const,
          'data-test-subj': 'digitalExperienceSessionBadge-environment',
        },
      ]
    : []),
];

const parseUrl = (value: string): URL | undefined => {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
};

/**
 * Where the session opens in the Kibana of the cluster it lives on: its page there, for a session
 * found through a remote cluster whose summary names its Kibana. None for this cluster's own.
 */
export const remoteSessionHref = (session: Session | undefined): string | undefined => {
  if (!session?.cluster || !session.kibanaUrl) {
    return undefined;
  }
  // The URL comes from a summary another cluster wrote: only a web address is linked to.
  const base = parseUrl(session.kibanaUrl);
  if (!base || (base.protocol !== 'https:' && base.protocol !== 'http:')) {
    return undefined;
  }
  // Keep the base path of a Kibana served under one, whatever slashes close it.
  const basePath = base.pathname.split('/').filter(Boolean);
  const path = [
    ...basePath,
    'app',
    DIGITAL_EXPERIENCE_FEATURE_ID,
    encodeURIComponent(session.serviceName),
    'sessions',
    encodeURIComponent(session.sessionId),
  ];
  return `${base.origin}/${path.join('/')}?source=otel`;
};

const ID_COPIED_LABEL = i18n.translate('xpack.digitalExperience.sessionDetail.idCopiedToast', {
  defaultMessage: 'Session ID copied',
});

const loadingPrompt = (
  <EuiEmptyPrompt
    data-test-subj="digitalExperienceSessionLoading"
    icon={<EuiLoadingLogo logo="logoObservability" size="xl" />}
    title={
      <h2>
        {i18n.translate('xpack.digitalExperience.sessionDetail.loadingTitle', {
          defaultMessage: 'Loading the session',
        })}
      </h2>
    }
  />
);

const isNotFound = (error: Error): boolean => (error as IHttpFetchError).response?.status === 404;

function SessionDetail({
  detail,
  formatters,
  serviceName,
  focus,
  onReplayTabChange,
}: {
  detail: SessionDetailResponse;
  formatters: ReturnType<typeof useFormatters>;
  serviceName: string;
  /** The part of the page the link to it asked to bring into view. */
  focus?: SessionDetailFocus;
  /** Asks for the recording of another browser tab, which loads the session again. */
  onReplayTabChange: (tabId: string) => void;
}) {
  const {
    session,
    pageVisits,
    pageVisitsTruncated,
    markers,
    markersTruncated,
    clickMarkers,
    clickMarkersTruncated,
    replayTabs,
    replayTabId,
    counts,
  } = detail;
  const { euiTheme } = useEuiTheme();
  const [filters, setFilters] = useState<ActivityFilters>(() => ({
    kinds: new Set(ACTIVITY_KINDS),
    search: '',
  }));
  // A long session starts with its visits closed, so that its page is not a wall of them.
  const [openVisits, setOpenVisits] = useState<ReadonlySet<number>>(() =>
    initialOpenVisits(pageVisits)
  );
  // The position, among the visits with issues, of the one the user stepped to.
  const [currentIssue, setCurrentIssue] = useState<number | null>(null);
  // The visit to bring to the top of the page, by its index, and a count that makes asking again scroll again.
  const [scrollRequest, setScrollRequest] = useState<{
    index: number;
    nonce: number;
    align?: 'start' | 'end';
  } | null>(null);
  const journeyRef = useRef<HTMLDivElement>(null);
  const replaySectionRef = useRef<HTMLDivElement>(null);
  const hasReplay = session.hasReplay === true;
  const headerHeight = useStickyHeaderHeight();
  // The section's top clears the layout's headers and the page's own sticky header, whose height
  // is measured after the first paint. The page scrolls on arrival and again when that height
  // settles, and no later: `focus` stays in the URL, so a later resize must not take the user back.
  const arrivedAtReplay = useRef(false);
  const settledHeaderHeight = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (focus !== 'replay' || !hasReplay) {
      return;
    }
    const firstArrival = !arrivedAtReplay.current;
    const headerSettled = settledHeaderHeight.current === undefined && headerHeight > 0;
    if (!firstArrival && !headerSettled) {
      return;
    }
    arrivedAtReplay.current = true;
    if (headerHeight > 0) {
      settledHeaderHeight.current = headerHeight;
    }
    replaySectionRef.current?.scrollIntoView?.({ block: 'start' });
    replaySectionRef.current?.focus({ preventScroll: true });
  }, [focus, hasReplay, headerHeight]);
  const {
    states: detailStates,
    request: requestDetails,
    retry: retryDetails,
  } = useVisitDetails({
    serviceName,
    sessionId: session.sessionId,
  });
  const timelineRef = useRef<HTMLDivElement>(null);
  const timelineHeight = useElementHeight(timelineRef);
  // Where the timeline would sit if it did not stick, to tell when it does.
  const timelineSentinelRef = useRef<HTMLDivElement>(null);
  const isTimelineStuck = useIsStuck(timelineSentinelRef, timelineRef, headerHeight);
  const toolbarRef = useRef<HTMLDivElement>(null);
  // Where the page is scrolled to in the journey, which only the timeline draws.
  const rangeStore = useMemo(createVisibleRangeStore, []);
  const toolbarHeight = useElementHeight(toolbarRef);
  const colors = useMemo(() => pageColors(pageVisits), [pageVisits]);
  const layout = useMemo(
    () => layoutWaterfall(session, pageVisits, markers),
    [session, pageVisits, markers]
  );
  const issues = useMemo(() => issueVisitIndexes(pageVisits), [pageVisits]);
  // A search narrows the journey to the visits with a match, across the whole session.
  const {
    matching,
    isSearching,
    failed: searchFailed,
    retry: retrySearch,
  } = useVisitMatches({
    serviceName,
    sessionId: session.sessionId,
    search: filters.search,
    kinds: filters.kinds,
  });
  const visibleVisits = useMemo<ReadonlySet<number> | null>(
    () =>
      matching === null
        ? null
        : new Set(
            pageVisits.flatMap(({ startTime }, index) => (matching.has(startTime) ? [index] : []))
          ),
    [matching, pageVisits]
  );
  // The session-level markers hold errors; the clicks come apart, as the replay alone marks them.
  const replayMarkers = useMemo(
    () => toReplayMarkers(pageVisits, [...markers, ...clickMarkers], colors),
    [pageVisits, markers, clickMarkers, colors]
  );
  const visibleIssues = useMemo(
    () => (visibleVisits === null ? issues : issues.filter((index) => visibleVisits.has(index))),
    [issues, visibleVisits]
  );
  const visibleCount = visibleVisits === null ? pageVisits.length : visibleVisits.size;
  const expandedCount =
    visibleVisits === null
      ? openVisits.size
      : [...openVisits].filter((index) => visibleVisits.has(index)).length;
  // The issue stepped to belongs to the visits shown before the search.
  useEffect(() => setCurrentIssue(null), [visibleVisits]);

  const scrollToVisit = useCallback((index: number, align?: 'start' | 'end') => {
    setScrollRequest((previous) => ({ index, nonce: (previous?.nonce ?? 0) + 1, align }));
  }, []);

  const openVisit = useCallback((index: number) => {
    setOpenVisits((previous) => (previous.has(index) ? previous : new Set(previous).add(index)));
  }, []);

  const toggleVisit = useCallback((index: number) => {
    setOpenVisits((previous) => {
      const next = new Set(previous);
      if (!next.delete(index)) {
        next.add(index);
      }
      return next;
    });
  }, []);

  // A visit on the waterfall opens, as a closed one has nothing to scroll to.
  const selectVisit = useCallback(
    (index: number) => {
      openVisit(index);
      scrollToVisit(index);
    },
    [openVisit, scrollToVisit]
  );

  const stepToIssue = useCallback(
    (direction: 1 | -1) => {
      const position = stepIssue(visibleIssues.length, currentIssue, direction);
      setCurrentIssue(position);
      selectVisit(visibleIssues[position]);
    },
    [visibleIssues, currentIssue, selectVisit]
  );

  // The end of a long journey is where the last visit is, which a windowed list has to draw to know.
  const jumpTo = (edge: 'top' | 'end') => {
    const shown = pageVisits
      .map((_, index) => index)
      .filter((index) => visibleVisits === null || visibleVisits.has(index));
    if (edge === 'end' && shown.length > VIRTUALIZE_ABOVE_VISITS) {
      scrollToVisit(shown[shown.length - 1], 'end');
      return;
    }
    // A windowed list measures what it draws as the page scrolls, which stops a smooth scroll.
    scrollToEdge(
      journeyRef.current,
      edge,
      shown.length > VIRTUALIZE_ABOVE_VISITS ? 'auto' : 'smooth'
    );
  };

  const shownVisits = () =>
    new Set(
      pageVisits.flatMap((_, index) =>
        visibleVisits === null || visibleVisits.has(index) ? [index] : []
      )
    );

  return (
    <>
      <SessionSummary session={session} formatters={formatters} />
      <EuiSpacer size="l" />
      {pageVisitsTruncated && (
        <>
          <KbnWarningCallout
            data-test-subj="digitalExperienceSessionTimelineTruncated"
            size="s"
            title={i18n.translate('xpack.digitalExperience.sessionDetail.timelineTruncatedTitle', {
              defaultMessage:
                'This session has more page views than can be shown, so the timeline and journey end early: showing the first {shown} of {total}.',
              values: { shown: pageVisits.length, total: session.pageViewCount },
            })}
          />
          <EuiSpacer size="m" />
        </>
      )}
      {markersTruncated && (
        <>
          <KbnWarningCallout
            data-test-subj="digitalExperienceSessionMarkersTruncated"
            size="s"
            title={i18n.translate('xpack.digitalExperience.sessionDetail.markersTruncatedTitle', {
              defaultMessage:
                'This session has more errors and frustration signals than the timeline can mark, so it marks only the first {shown}.',
              values: { shown: markers.length },
            })}
          />
          <EuiSpacer size="m" />
        </>
      )}
      {session.hasReplay === true && (
        <div
          ref={replaySectionRef}
          tabIndex={-1}
          data-test-subj="digitalExperienceSessionReplaySection"
          css={{
            scrollMarginTop: `calc(${LAYOUT_HEADERS} + ${headerHeight}px + ${euiTheme.size.s})`,
            outline: 'none',
          }}
        >
          <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false} wrap>
            <EuiFlexItem grow={true}>
              <EuiTitle size="xs">
                <h2>
                  {i18n.translate('xpack.digitalExperience.sessionDetail.replayTitle', {
                    defaultMessage: 'Replay',
                  })}
                </h2>
              </EuiTitle>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <ReplayTrigger
                trigger={replayTabs.find((tab) => tab.tabId === replayTabId)?.trigger ?? null}
              />
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiSpacer size="m" />
          {clickMarkersTruncated && (
            <>
              <KbnWarningCallout
                data-test-subj="digitalExperienceSessionClickMarkersTruncated"
                size="s"
                title={i18n.translate(
                  'xpack.digitalExperience.sessionDetail.clickMarkersTruncatedTitle',
                  {
                    defaultMessage:
                      'This session has more clicks than the replay can mark, so it marks only the first {shown}.',
                    values: { shown: clickMarkers.length },
                  }
                )}
              />
              <EuiSpacer size="m" />
            </>
          )}
          <ReplayRecordingDetails
            tabs={replayTabs}
            tabId={replayTabId}
            formatters={formatters}
            onTabChange={onReplayTabChange}
          />
          <SessionReplay
            serviceName={session.serviceName}
            sessionId={session.sessionId}
            cluster={session.cluster}
            tabId={replayTabId}
            markers={replayMarkers}
          />
          <EuiSpacer size="l" />
        </div>
      )}
      {pageVisits.length === 0 ? (
        <EuiEmptyPrompt
          data-test-subj="digitalExperienceSessionNoPageVisits"
          iconType="document"
          titleSize="xs"
          title={
            <h3>
              {i18n.translate('xpack.digitalExperience.sessionDetail.noPageVisitsTitle', {
                defaultMessage: 'No page views in this session',
              })}
            </h3>
          }
          body={
            <p>
              {i18n.translate('xpack.digitalExperience.sessionDetail.noPageVisitsDescription', {
                defaultMessage:
                  'Its events may be past their retention, or not readable with your privileges.',
              })}
            </p>
          }
        />
      ) : (
        <>
          {/* Section titles sit above their content, as the journey's cards are panels. */}
          <EuiTitle size="xs">
            <h2>
              {i18n.translate('xpack.digitalExperience.sessionDetail.timelineTitle', {
                defaultMessage: 'Timeline',
              })}
            </h2>
          </EuiTitle>
          <EuiSpacer size="s" />
          <TimelineLegend colors={colors} />
          <EuiSpacer size="s" />
          <div ref={timelineSentinelRef} aria-hidden={true} />
          {/* Sticks under the page's header, so the whole session stays in reach while its journey scrolls. */}
          <div
            ref={timelineRef}
            data-test-subj="digitalExperienceStickyTimeline"
            css={css({
              position: 'sticky',
              top: `calc(${LAYOUT_HEADERS} + ${headerHeight}px)`,
              zIndex: euiTheme.levels.header,
              background: euiTheme.colors.backgroundBasePlain,
              paddingBottom: euiTheme.size.xs,
            })}
          >
            <EuiPanel hasBorder paddingSize="s">
              <SessionWaterfall
                layout={layout}
                pageVisits={pageVisits}
                colors={colors}
                visibleVisits={visibleVisits}
                rangeStore={rangeStore}
                showScrollPosition={isTimelineStuck}
                startTime={session.startTime}
                onSelectVisit={selectVisit}
              />
            </EuiPanel>
          </div>
          <EuiSpacer size="l" />
          <EuiTitle size="xs">
            <h2>
              {i18n.translate('xpack.digitalExperience.sessionDetail.journeyTitle', {
                defaultMessage: 'Page journey',
              })}
            </h2>
          </EuiTitle>
          <EuiSpacer size="s" />
          <div
            ref={journeyRef}
            css={css({
              [HEADER_HEIGHT_VAR]: `${headerHeight + timelineHeight}px`,
              ...(toolbarHeight > 0 ? { [TOOLBAR_HEIGHT_VAR]: `${toolbarHeight}px` } : {}),
            })}
          >
            <JourneyToolbar
              filters={filters}
              counts={counts}
              onFiltersChange={setFilters}
              isSearching={isSearching}
              visitCount={pageVisits.length}
              matchCount={visibleVisits === null ? null : visibleCount}
              expandedCount={expandedCount}
              issueCount={visibleIssues.length}
              currentIssue={currentIssue}
              onExpandAll={() => setOpenVisits(shownVisits())}
              onCollapseAll={() => setOpenVisits(new Set())}
              onExpandIssues={() => setOpenVisits(new Set(visibleIssues))}
              onStepIssue={stepToIssue}
              onJump={jumpTo}
              containerRef={toolbarRef}
            />
            <EuiSpacer size="m" />
            {searchFailed && (
              <>
                <KbnWarningCallout
                  size="s"
                  title={i18n.translate('xpack.digitalExperience.sessionDetail.searchFailed', {
                    defaultMessage: 'Could not search the page visits of this session',
                  })}
                  actionProps={{
                    primary: {
                      children: i18n.translate(
                        'xpack.digitalExperience.sessionDetail.searchRetry',
                        {
                          defaultMessage: 'Try again',
                        }
                      ),
                      onClick: retrySearch,
                      'data-test-subj': 'digitalExperienceSearchRetry',
                      ...getEbtProps({
                        action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
                        element: SESSIONS_EBT_ELEMENTS.ACTIVITY_SEARCH,
                      }),
                    },
                  }}
                  data-test-subj="digitalExperienceSearchError"
                />
                <EuiSpacer size="m" />
              </>
            )}
            {visibleVisits !== null && visibleVisits.size === 0 && (
              <EuiText
                size="s"
                color="subdued"
                textAlign="center"
                data-test-subj="digitalExperienceNoVisitMatches"
              >
                {i18n.translate('xpack.digitalExperience.sessionDetail.noVisitMatches', {
                  defaultMessage: 'No page visit of this session matches the search.',
                })}
              </EuiText>
            )}
            <PageJourney
              visits={pageVisits}
              colors={colors}
              filters={filters}
              formatters={formatters}
              scrollRequest={scrollRequest}
              openVisits={openVisits}
              visibleVisits={visibleVisits}
              currentVisit={currentIssue === null ? null : visibleIssues[currentIssue]}
              detailStates={detailStates}
              onToggleVisit={toggleVisit}
              onRequestDetails={requestDetails}
              onRetryDetails={retryDetails}
              rangeStore={rangeStore}
              topEdge={toolbarRef}
            />
          </div>
        </>
      )}
    </>
  );
}

/** A session: its summary, a waterfall of its page visits, and what happened on each page. */
export function SessionDetailPage({
  serviceName,
  sessionId,
}: {
  serviceName: string;
  sessionId: string;
}) {
  const apiClient = useApiClient();
  const { notifications } = useKibanaServices();
  const formatters = useFormatters();
  const { query } = useDigitalExperienceParams('/{serviceName}/sessions/{sessionId}');
  const { overviewHref, sessionsHref } = useApplicationLinks(serviceName, query.source);
  const backHref = sessionsHref(pickSessionsListQuery(query));
  const [flyoutChoice, setFlyoutChoice] = usePersistedChoice(
    FLYOUT_STORAGE_KEY,
    FLYOUT_CHOICES,
    'flyout'
  );
  const flyoutOpen = flyoutChoice === 'flyout';

  // Another session opens at its top.
  const pageRef = useRef<HTMLDivElement>(null);
  const shownSessionId = useRef(sessionId);
  useEffect(() => {
    if (shownSessionId.current !== sessionId) {
      shownSessionId.current = sessionId;
      // A session opened at its replay scrolls there once it has loaded.
      if (query.focus !== 'replay') {
        pageRef.current?.scrollIntoView?.({ block: 'start' });
      }
    }
  }, [sessionId, query.focus]);

  useRouteBreadcrumb([
    { text: serviceName, href: overviewHref },
    { text: SESSIONS_LABEL, href: backHref },
    { text: shortSessionId(sessionId) },
  ]);

  // The tab the user chose to replay, for the session it was chosen in: another session starts
  // with its first tab.
  const [replayTabChoice, setReplayTabChoice] = useState<{ sessionId: string; tabId: string }>();
  const replayTab = replayTabChoice?.sessionId === sessionId ? replayTabChoice.tabId : undefined;

  const {
    value: detail,
    loading,
    error,
    refresh,
  } = useAbortableAsync(
    ({ signal }) =>
      apiClient.fetch(
        'GET /internal/digital_experience/applications/{serviceName}/sessions/{sessionId}',
        {
          signal,
          params: {
            path: { serviceName, sessionId },
            ...(replayTab ? { query: { replayTab } } : {}),
          },
        }
      ),
    [apiClient, serviceName, sessionId, replayTab],
    { unsetValueOnError: true }
  );

  const renderContent = () => {
    if (error && isNotFound(error)) {
      return (
        <EuiEmptyPrompt
          data-test-subj="digitalExperienceSessionNotFound"
          iconType="magnify"
          title={
            <h2>
              {i18n.translate('xpack.digitalExperience.sessionDetail.notFoundTitle', {
                defaultMessage: 'Session not found',
              })}
            </h2>
          }
          body={
            <p>
              {i18n.translate('xpack.digitalExperience.sessionDetail.notFoundDescription', {
                defaultMessage:
                  'There is no session {sessionId} for {serviceName}. It may be past its retention, or not readable with your privileges.',
                values: { sessionId, serviceName },
              })}
            </p>
          }
          actions={
            <EuiButton
              data-test-subj="digitalExperienceSessionNotFoundBack"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.BACK_TO_SESSIONS,
                element: SESSIONS_EBT_ELEMENTS.SESSION_NOT_FOUND_BACK,
              })}
              href={backHref}
            >
              {BACK_TO_SESSIONS}
            </EuiButton>
          }
        />
      );
    }
    if (error) {
      return (
        <LoadErrorPrompt
          data-test-subj="digitalExperienceSessionError"
          retryDataTestSubj="digitalExperienceSessionRetry"
          retryEbtElement={SESSIONS_EBT_ELEMENTS.SESSION_RETRY}
          title={i18n.translate('xpack.digitalExperience.sessionDetail.loadErrorTitle', {
            defaultMessage: 'Could not load the session',
          })}
          error={error}
          onRetry={refresh}
        />
      );
    }
    // While the next session loads, the previous one stays, under a progress bar.
    if (!detail) {
      return loadingPrompt;
    }
    // Keyed, so that what the user expanded or filtered on one session doesn't carry to the next.
    return (
      <SessionDetail
        key={detail.session.sessionId}
        detail={detail}
        formatters={formatters}
        serviceName={serviceName}
        // Not the session on its way out, which stays on screen while the next one loads.
        focus={detail.session.sessionId === sessionId ? query.focus : undefined}
        onReplayTabChange={(tabId) => setReplayTabChoice({ sessionId, tabId })}
      />
    );
  };

  const copySessionId = () => {
    if (copyToClipboard(sessionId)) {
      notifications.toasts.addSuccess(ID_COPIED_LABEL);
    }
  };

  // While the next session loads, the previous one stays on screen, but its header must not
  // describe a session other than the one in the breadcrumb.
  const session = detail?.session.sessionId === sessionId ? detail.session : undefined;
  const discoverTimeRange = useMemo(
    () => (session ? sessionTimeRange(session) : undefined),
    [session]
  );
  const { indices, isLoading: isIndicesLoading } = useIndices();
  // The session's events are on the cluster it lives on, which another cluster being down must
  // not make partial. Under cross-project search the space's indices say where, so wait for them.
  const remoteHref = remoteSessionHref(session);
  const discoverHref = useDiscoverHref(
    session && !isIndicesLoading
      ? sessionEsqlQuery(session, indicesOfSession(indices, session.cluster))
      : undefined,
    discoverTimeRange
  );
  const copyIdItem = {
    type: 'button' as const,
    label: COPY_ID_LABEL,
    onClick: copySessionId,
    'data-test-subj': 'digitalExperienceSessionIdCopy',
  };
  // Who and when once the session loads; the header holds three items, so the ID moves to the summary.
  const metadata: AppHeaderMetadataItems = session
    ? [
        {
          type: 'text',
          label: USER_LABEL,
          value: session.user ?? ANONYMOUS_USER,
          'data-test-subj': 'digitalExperienceSessionUser',
        },
        {
          type: 'text',
          label: STARTED_LABEL,
          value: `${formatters.formatDate(session.startTime)} · ${formatSessionDuration(
            session.durationMs
          )}`,
          'data-test-subj': 'digitalExperienceSessionStarted',
        },
        copyIdItem,
      ]
    : [
        {
          type: 'text',
          label: SESSION_ID_LABEL,
          value: sessionId,
          'data-test-subj': 'digitalExperienceSessionId',
        },
        copyIdItem,
      ];

  return (
    <>
      <div data-test-subj="digitalExperienceSessionPage" ref={pageRef}>
        {/* The header's back is the way to the list, so there is no in-page back button, and Chrome
      Next shows a single back control. */}
        <AppHeader
          title={i18n.translate('xpack.digitalExperience.sessionDetail.title', {
            defaultMessage: 'Session',
          })}
          back={{ href: backHref, label: SESSIONS_LABEL }}
          badges={session ? sessionBadges(session) : undefined}
          metadata={metadata}
          menu={{
            items: [
              {
                id: 'sessionsList',
                order: 1,
                label: SESSIONS_LIST_LABEL,
                iconType: 'menuRight',
                isSelected: flyoutOpen,
                run: () => setFlyoutChoice(flyoutOpen ? 'hidden' : 'flyout'),
                testId: 'digitalExperienceSessionsListToggle',
                ebt: { action: DIGITAL_EXPERIENCE_EBT_ACTIONS.TOGGLE_SESSIONS_LIST },
              },
              ...(remoteHref
                ? [
                    {
                      id: 'openInRemoteKibana',
                      order: 3,
                      label: i18n.translate(
                        'xpack.digitalExperience.sessionDetail.openInRemoteKibana',
                        {
                          defaultMessage: 'Open in {cluster}',
                          values: { cluster: session?.cluster ?? '' },
                        }
                      ),
                      iconType: 'external',
                      href: remoteHref,
                      testId: 'digitalExperienceSessionOpenInRemoteKibana',
                    },
                  ]
                : []),
              ...(discoverHref
                ? [
                    {
                      id: 'openInDiscover',
                      order: 2,
                      label: OPEN_IN_DISCOVER_LABEL,
                      iconType: 'discoverApp',
                      href: discoverHref,
                      testId: 'digitalExperienceSessionOpenInDiscover',
                      ebt: { action: DIGITAL_EXPERIENCE_EBT_ACTIONS.OPEN_IN_DISCOVER },
                    },
                  ]
                : []),
            ],
          }}
        />
        {/* The app shell is unpadded, so the header spans the page; the content pads itself. */}
        <div css={{ position: 'relative' }}>
          {loading && detail && (
            <EuiProgress
              size="xs"
              color="accent"
              position="absolute"
              data-test-subj="digitalExperienceSessionLoadingNext"
            />
          )}
        </div>
        <EuiPageSection paddingSize="m" restrictWidth={false}>
          {renderContent()}
        </EuiPageSection>
      </div>
      {flyoutOpen && (
        <SessionsFlyout onClose={() => setFlyoutChoice('hidden')}>
          <SessionsRail
            serviceName={serviceName}
            sessionId={sessionId}
            source={query.source}
            onHide={() => setFlyoutChoice('hidden')}
          />
        </SessionsFlyout>
      )}
    </>
  );
}
