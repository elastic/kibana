/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { css } from '@emotion/react';
import {
  EuiBadge,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import type { SessionPageVisit } from '../../../../common/sessions';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, SESSIONS_EBT_ELEMENTS } from '../../../ebt_constants';
import { WebVitalBadges } from '../../../components/web_vital_badges';
import type { Formatters } from '../../../hooks/use_formatters';
import { UNKNOWN_PAGE } from '../../../labels';
import { formatBytes } from '../../../utils/format_bytes';
import { formatSessionDuration } from '../../../utils/format_session_duration';
import type { VisitDetailsState } from '../hooks/use_visit_details';
import {
  ALL_ACTIVITY_FILTERS,
  buildVisitActivity,
  findIssueTargets,
  formatElapsed,
  type ActivityFilters,
  type IssueKind,
} from '../utils/visit_activity';
import {
  AUTO_COLLAPSE_ABOVE_VISITS,
  VIRTUALIZE_ABOVE_VISITS,
  scrollContainerOf,
} from '../utils/journey_navigation';
import { visibleRangeOf, type VisibleRangeStore } from '../utils/visible_range';

/** How often the timeline's highlight follows the scroll: often enough to look continuous, and rarely enough to cost nothing. */
const RANGE_TRACKING_INTERVAL_MS = 100;
import { JOURNEY_TOOLBAR_HEIGHT_PX, STICKY_TOP, TOOLBAR_HEIGHT_VAR } from './journey_toolbar';
import { VirtualList } from './virtual_list';
import { VisitActivity, type ActivityFocus } from './visit_activity';

const IN_APP_NAVIGATION_LABEL = i18n.translate(
  'xpack.digitalExperience.sessionDetail.journey.inAppNavigation',
  { defaultMessage: 'In-app navigation' }
);

/** The visit's numbers: how it loaded, its requests, clicks and errors, which the session already counts. */
function VisitBadges({
  visit,
  onGoToIssue,
}: {
  visit: SessionPageVisit;
  /** Opens the visit and shows its next issue of a kind. */
  onGoToIssue: (kind: IssueKind) => void;
}) {
  const { failedRequestCount: failed, transferSize: transferred, requestCount } = visit;
  return (
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
      <EuiFlexItem grow={false}>
        {visit.load === null ? (
          <EuiBadge color="hollow" iconType="sortRight">
            {IN_APP_NAVIGATION_LABEL}
          </EuiBadge>
        ) : (
          // A page load whose load event never fired, e.g. the user left first, is neither.
          visit.load.loadMs !== null && (
            <EuiBadge
              color="hollow"
              iconType="refreshTime"
              data-test-subj="digitalExperienceVisitLoad"
            >
              {i18n.translate('xpack.digitalExperience.sessionDetail.journey.loadedIn', {
                defaultMessage: 'Loaded in {duration}',
                values: { duration: formatElapsed(visit.load.loadMs) },
              })}
            </EuiBadge>
          )
        )}
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiBadge color="hollow" iconType="globe" data-test-subj="digitalExperienceVisitRequests">
          {transferred > 0
            ? i18n.translate('xpack.digitalExperience.sessionDetail.journey.requestsWithSize', {
                defaultMessage: '{count, plural, one {# request} other {# requests}} · {size}',
                values: { count: requestCount, size: formatBytes(transferred) },
              })
            : i18n.translate('xpack.digitalExperience.sessionDetail.journey.requests', {
                defaultMessage: '{count, plural, one {# request} other {# requests}}',
                values: { count: requestCount },
              })}
        </EuiBadge>
      </EuiFlexItem>
      {failed > 0 && (
        <EuiFlexItem grow={false}>
          <EuiBadge
            color="danger"
            iconType="warning"
            onClick={() => onGoToIssue('failed')}
            onClickAriaLabel={i18n.translate(
              'xpack.digitalExperience.sessionDetail.journey.goToFailedRequest',
              {
                defaultMessage:
                  '{count, plural, one {Show the failed request} other {Show the next of # failed requests}}',
                values: { count: failed },
              }
            )}
            data-test-subj="digitalExperienceVisitFailed"
          >
            {i18n.translate('xpack.digitalExperience.sessionDetail.journey.failedRequests', {
              defaultMessage: '{count} failed',
              values: { count: failed },
            })}
          </EuiBadge>
        </EuiFlexItem>
      )}
      <EuiFlexItem grow={false}>
        <EuiBadge color="hollow" iconType="clickLeft">
          {i18n.translate('xpack.digitalExperience.sessionDetail.journey.clicksLabel', {
            defaultMessage: '{count, plural, one {# click} other {# clicks}}',
            values: { count: visit.clickCount },
          })}
        </EuiBadge>
      </EuiFlexItem>
      {visit.errorCount > 0 && (
        <EuiFlexItem grow={false}>
          <EuiBadge
            color="danger"
            iconType="error"
            onClick={() => onGoToIssue('error')}
            onClickAriaLabel={i18n.translate(
              'xpack.digitalExperience.sessionDetail.journey.goToError',
              {
                defaultMessage:
                  '{count, plural, one {Show the error} other {Show the next of # errors}}',
                values: { count: visit.errorCount },
              }
            )}
            data-test-subj="digitalExperienceVisitErrors"
          >
            {i18n.translate('xpack.digitalExperience.sessionDetail.journey.errorsLabel', {
              defaultMessage: '{count, plural, one {# error} other {# errors}}',
              values: { count: visit.errorCount },
            })}
          </EuiBadge>
        </EuiFlexItem>
      )}
      {visit.frustrationCount > 0 && (
        <EuiFlexItem grow={false}>
          <EuiBadge
            color="danger"
            iconType="faceSad"
            onClick={() => onGoToIssue('frustration')}
            onClickAriaLabel={i18n.translate(
              'xpack.digitalExperience.sessionDetail.journey.goToFrustration',
              {
                defaultMessage:
                  '{count, plural, one {Show the frustration signal} other {Show the next of # frustration signals}}',
                values: { count: visit.frustrationCount },
              }
            )}
            data-test-subj="digitalExperienceVisitFrustration"
          >
            {i18n.translate('xpack.digitalExperience.sessionDetail.journey.frustrationLabel', {
              defaultMessage:
                '{count, plural, one {# frustration signal} other {# frustration signals}}',
              values: { count: visit.frustrationCount },
            })}
          </EuiBadge>
        </EuiFlexItem>
      )}
      <EuiFlexItem grow={false}>
        <WebVitalBadges webVitals={visit.webVitals} />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}

/**
 * One visit's card. It is memoized, with handlers that take what names the visit, so that a visit
 * loading its details, or opening, draws that card and not the hundreds of others.
 */
const VisitCard = memo(function VisitCard({
  index,
  visit,
  color,
  filters,
  formatDate,
  registerVisit,
  isOpen,
  isCurrent,
  details,
  onToggle,
  onRequestDetails,
  onRetryDetails,
  onShowAllActivity,
}: {
  index: number;
  visit: SessionPageVisit;
  color: string | undefined;
  filters: ActivityFilters;
  formatDate: Formatters['formatDate'];
  registerVisit: (index: number, element: HTMLElement | null) => void;
  isOpen: boolean;
  /** The visit the user stepped to among those with issues. */
  isCurrent: boolean;
  /** Undefined while loading, or until the visit is open. */
  details: VisitDetailsState | undefined;
  onToggle: (index: number) => void;
  onRequestDetails: (startTime: string) => void;
  onRetryDetails: (startTime: string) => void;
  /** Clears the filters of the activity, which may hide the issue a badge leads to. */
  onShowAllActivity: () => void;
}) {
  const { euiTheme } = useEuiTheme();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const loaded = details?.status === 'loaded' ? details.detail : undefined;
  // Closed visits build nothing: a long session has hundreds of them.
  const activity = useMemo(
    () =>
      isOpen && loaded
        ? buildVisitActivity(visit, loaded.events, loaded.requests, filters)
        : undefined,
    [isOpen, visit, loaded, filters]
  );
  const { startTime } = visit;
  const requestDetails = useCallback(
    () => onRequestDetails(startTime),
    [onRequestDetails, startTime]
  );
  const retryDetails = useCallback(() => onRetryDetails(startTime), [onRetryDetails, startTime]);
  const toggle = useCallback(() => onToggle(index), [onToggle, index]);
  // The issue a badge led to: opening the card shows it once its activity has loaded.
  const [focus, setFocus] = useState<ActivityFocus>();
  const goToIssue = useCallback(
    (kind: IssueKind) => {
      if (!isOpen) {
        onToggle(index);
      }
      setFocus((current) => ({
        kind,
        // Each click on the same badge goes to the next issue of its kind.
        ordinal: current?.kind === kind ? current.ordinal + 1 : 0,
        id: (current?.id ?? 0) + 1,
      }));
    },
    [isOpen, onToggle, index]
  );
  // The badges count every issue, whatever the filters: when they hide the one a badge leads to,
  // the filters are cleared, so that it shows.
  const revealedFocusId = useRef<number>();
  useEffect(() => {
    if (!focus || !loaded || !activity || revealedFocusId.current === focus.id) {
      return;
    }
    // Looked at once, for the click that asked: the filters the user sets after it are theirs.
    revealedFocusId.current = focus.id;
    if (findIssueTargets(activity.rows, focus.kind).length > 0) {
      return;
    }
    const everything = buildVisitActivity(
      visit,
      loaded.events,
      loaded.requests,
      ALL_ACTIVITY_FILTERS
    );
    if (findIssueTargets(everything.rows, focus.kind).length > 0) {
      onShowAllActivity();
    }
  }, [focus, loaded, activity, visit, onShowAllActivity]);
  // A card the user closes shows its issues no more when it opens again.
  useEffect(() => {
    if (!isOpen) {
      setFocus(undefined);
      // The next click numbers from 1 again.
      revealedFocusId.current = undefined;
    }
  }, [isOpen]);
  // A card that is open and has nothing loaded asks for it, as it is drawn: a windowed journey
  // only draws the cards near the screen, so the ones that load are the ones that are looked at.
  const needsDetails = isOpen && details === undefined;
  useEffect(() => {
    if (needsDetails) {
      requestDetails();
    }
  }, [needsDetails, requestDetails]);

  // Visits with no page share one label, as the waterfall gives them one colour.
  const page = visit.page ?? UNKNOWN_PAGE;
  // Clears the fixed (classic) or sticky (grid layout) headers, the page's own header and the
  // toolbar when scrolled to, with a gap.
  const visitCss = useMemo(
    () =>
      css({
        scrollMarginTop: `calc(${STICKY_TOP} + var(${TOOLBAR_HEIGHT_VAR}, ${JOURNEY_TOOLBAR_HEIGHT_PX}px) + ${euiTheme.size.m})`,
      }),
    [euiTheme]
  );
  const panelCss = useMemo(
    () =>
      css({
        borderLeft: `${euiTheme.size.xs} solid ${color}`,
        ...(isCurrent ? { boxShadow: `0 0 0 2px ${euiTheme.colors.primary}` } : {}),
      }),
    [euiTheme, color, isCurrent]
  );
  const registerCard = useCallback(
    (element: HTMLDivElement | null) => {
      cardRef.current = element;
      registerVisit(index, element);
    },
    [registerVisit, index]
  );
  const toggleLabel = isOpen
    ? i18n.translate('xpack.digitalExperience.sessionDetail.journey.collapseVisit', {
        defaultMessage: 'Collapse page visit {position}',
        values: { position: index + 1 },
      })
    : i18n.translate('xpack.digitalExperience.sessionDetail.journey.expandVisit', {
        defaultMessage: 'Expand page visit {position}',
        values: { position: index + 1 },
      });

  const renderBody = () => {
    if (details?.status === 'error') {
      return (
        <KbnDangerCallout
          announceOnMount
          size="s"
          title={i18n.translate('xpack.digitalExperience.sessionDetail.journey.loadVisitFailed', {
            defaultMessage: 'Could not load what happened on this page',
          })}
          actionProps={{
            primary: {
              children: i18n.translate('xpack.digitalExperience.sessionDetail.journey.retryVisit', {
                defaultMessage: 'Try again',
              }),
              onClick: retryDetails,
              'data-test-subj': 'digitalExperienceVisitRetry',
              ...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.TOGGLE_VISIT,
                element: SESSIONS_EBT_ELEMENTS.VISIT_TOGGLE,
              }),
            },
          }}
          data-test-subj="digitalExperienceVisitError"
        />
      );
    }
    if (!loaded || !activity) {
      return (
        <div data-test-subj="digitalExperienceVisitLoading">
          <EuiSkeletonText lines={3} size="s" isLoading />
        </div>
      );
    }
    return (
      <>
        {(loaded.eventsTruncated || loaded.requestsTruncated) && (
          <>
            <KbnWarningCallout
              size="s"
              title={i18n.translate(
                'xpack.digitalExperience.sessionDetail.journey.visitTruncated',
                {
                  defaultMessage:
                    'This page did more than can be shown, so its activity ends early.',
                }
              )}
              data-test-subj="digitalExperienceVisitTruncated"
            />
            <EuiSpacer size="s" />
          </>
        )}
        <VisitActivity activity={activity} pageUrl={visit.url} focus={focus} />
      </>
    );
  };

  return (
    <div ref={registerCard} css={visitCss}>
      <EuiPanel
        hasBorder
        paddingSize="m"
        data-test-subj="digitalExperiencePageVisit"
        css={panelCss}
      >
        <EuiFlexGroup gutterSize="s" alignItems="baseline" responsive={false} wrap>
          <EuiFlexItem grow={false}>
            <EuiButtonIcon
              size="xs"
              color="text"
              iconType={isOpen ? 'chevronSingleDown' : 'chevronSingleRight'}
              aria-label={toggleLabel}
              aria-expanded={isOpen}
              onClick={toggle}
              data-test-subj="digitalExperienceVisitToggle"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.TOGGLE_VISIT,
                element: SESSIONS_EBT_ELEMENTS.VISIT_TOGGLE,
              })}
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiBadge color="hollow">{index + 1}</EuiBadge>
          </EuiFlexItem>
          <EuiFlexItem css={css({ minWidth: 0 })}>
            <EuiTitle size="xxs">
              <h3
                className="eui-textTruncate"
                title={visit.url ?? page}
                css={css({ fontFamily: euiTheme.font.familyCode })}
              >
                {page}
              </h3>
            </EuiTitle>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued">
              {i18n.translate('xpack.digitalExperience.sessionDetail.journey.visitTimeLabel', {
                defaultMessage: '{startTime} for {duration}',
                values: {
                  startTime: formatDate(visit.startTime),
                  duration: formatSessionDuration(visit.durationMs),
                },
              })}
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
        <EuiSpacer size="s" />
        <VisitBadges visit={visit} onGoToIssue={goToIssue} />
        {isOpen && (
          <>
            <EuiSpacer size="m" />
            <div
              role="region"
              aria-label={i18n.translate(
                'xpack.digitalExperience.sessionDetail.journey.eventsLabel',
                {
                  defaultMessage: 'Events on {page}',
                  values: { page },
                }
              )}
            >
              {renderBody()}
            </div>
          </>
        )}
      </EuiPanel>
    </div>
  );
});

/**
 * One card per page visit, in order: the page, how it loaded and its counts and web vitals, and
 * once the card is open, what happened on it as a waterfall of its requests with its clicks,
 * errors and web vitals.
 */
export function PageJourney({
  visits,
  colors,
  filters,
  formatters: { formatDate },
  scrollRequest,
  openVisits,
  visibleVisits,
  currentVisit,
  detailStates,
  onToggleVisit,
  onRequestDetails,
  onRetryDetails,
  onShowAllActivity,
  rangeStore,
  topEdge,
}: {
  visits: SessionPageVisit[];
  colors: Map<string, string>;
  filters: ActivityFilters;
  formatters: Formatters;
  /** A visit to bring to the top of the page; a new request, whatever its visit, scrolls again. */
  scrollRequest: { index: number; nonce: number; align?: 'start' | 'end' } | null;
  openVisits: ReadonlySet<number>;
  /** The visits a search leaves, by index, or null when every visit shows. */
  visibleVisits: ReadonlySet<number> | null;
  currentVisit: number | null;
  detailStates: ReadonlyMap<string, VisitDetailsState>;
  onToggleVisit: (index: number) => void;
  onRequestDetails: (startTime: string) => void;
  onRetryDetails: (startTime: string) => void;
  /** Clears the filters of the activity, which may hide the issue a badge leads to. */
  onShowAllActivity: () => void;
  /** Told which visits are on the screen as the page scrolls, for the timeline to highlight. */
  rangeStore: VisibleRangeStore;
  /** What sticks to the top of the page above the journey, which the visits on the screen start under. */
  topEdge: RefObject<HTMLElement>;
}) {
  const root = useRef<HTMLDivElement>(null);
  const trackRange = useRef<() => void>();
  const elements = useRef(new Map<number, HTMLElement>());
  const registerVisit = useCallback((index: number, element: HTMLElement | null) => {
    if (element) {
      elements.current.set(index, element);
    } else {
      elements.current.delete(index);
    }
  }, []);

  // The visits the journey lists, by index, in order.
  const shown = useMemo(
    () =>
      visits.flatMap((_, index) =>
        visibleVisits === null || visibleVisits.has(index) ? [index] : []
      ),
    [visits, visibleVisits]
  );
  const isWindowed = shown.length > VIRTUALIZE_ABOVE_VISITS;
  // A short session has nothing to point at on its timeline, where a highlight would cover most of
  // it: only a long one is tracked, whatever a search leaves of it.
  const isTracked = visits.length > AUTO_COLLAPSE_ABOVE_VISITS;
  const shownRef = useRef(shown);
  shownRef.current = shown;

  // Which visits are on the screen, as the page scrolls: read from the cards drawn, which are the
  // ones near it, so the cost is the same for a journey of any length.
  useEffect(() => {
    const element = root.current;
    if (!element || !isTracked) {
      rangeStore.set(null);
      return;
    }
    const scroller = scrollContainerOf(element);
    const scrolled: HTMLElement | Window = scroller ?? window;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastRun = 0;
    // Run between frames, as a task of its own: the layout is clean then, where in a frame callback
    // it would be dirtied by what the page has just drawn, and reading it would force it again.
    const trackVisibleRange = () => {
      timer = undefined;
      lastRun = performance.now();
      const viewTop =
        topEdge.current?.getBoundingClientRect().bottom ??
        (scroller ? scroller.getBoundingClientRect().top : 0);
      const viewBottom = scroller ? scroller.getBoundingClientRect().bottom : window.innerHeight;
      const cards = [...elements.current].map(([index, card]) => {
        const { top, bottom } = card.getBoundingClientRect();
        return { index, top, bottom };
      });
      const range = visibleRangeOf(cards, viewTop, viewBottom);
      const { current: listed } = shownRef;
      // Every visit the journey lists is on the screen: nothing to point at.
      const coversJourney =
        range !== null &&
        listed.length > 0 &&
        range.first <= listed[0] &&
        range.last >= listed[listed.length - 1];
      rangeStore.set(coversJourney ? null : range);
    };
    // At most every so often, however the page scrolls: the highlight only needs to be about right.
    const schedule = () => {
      if (timer === undefined) {
        timer = setTimeout(
          trackVisibleRange,
          Math.max(0, RANGE_TRACKING_INTERVAL_MS - (performance.now() - lastRun))
        );
      }
    };
    trackRange.current = schedule;
    scrolled.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    // A card that grows or shrinks on its own, as it shows more of what a visit did, moves the
    // ones below it without the page scrolling.
    const resizeObserver =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule);
    resizeObserver?.observe(element);
    schedule();
    return () => {
      resizeObserver?.disconnect();
      clearTimeout(timer);
      scrolled.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      trackRange.current = undefined;
      rangeStore.set(null);
    };
  }, [isTracked, rangeStore, topEdge]);

  // Cards move without a scroll when they open, close or finish loading.
  useEffect(() => {
    trackRange.current?.();
  });

  // Cards that are all drawn scroll themselves into place; a windowed list scrolls by position.
  useEffect(() => {
    if (!isWindowed && scrollRequest) {
      elements.current
        .get(scrollRequest.index)
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [isWindowed, scrollRequest]);
  const windowedRequest = useMemo(() => {
    const position = scrollRequest ? shown.indexOf(scrollRequest.index) : -1;
    return scrollRequest && position >= 0
      ? { position, nonce: scrollRequest.nonce, align: scrollRequest.align ?? 'start' }
      : null;
  }, [scrollRequest, shown]);

  const card = (index: number): ReactNode => {
    const visit = visits[index];
    return (
      <VisitCard
        index={index}
        visit={visit}
        color={colors.get(visit.page ?? UNKNOWN_PAGE)}
        filters={filters}
        formatDate={formatDate}
        registerVisit={registerVisit}
        isOpen={openVisits.has(index)}
        isCurrent={currentVisit === index}
        details={detailStates.get(visit.startTime)}
        onToggle={onToggleVisit}
        onRequestDetails={onRequestDetails}
        onRetryDetails={onRetryDetails}
        onShowAllActivity={onShowAllActivity}
      />
    );
  };

  return (
    <div ref={root}>
      {isWindowed ? (
        <div data-test-subj="digitalExperiencePageJourney">
          <VirtualList
            count={shown.length}
            renderItem={(position) => card(shown[position])}
            scrollRequest={windowedRequest}
          />
        </div>
      ) : (
        <EuiFlexGroup
          direction="column"
          gutterSize="m"
          data-test-subj="digitalExperiencePageJourney"
        >
          {shown.map((index) => (
            <EuiFlexItem key={`${visits[index].startTime}-${index}`}>{card(index)}</EuiFlexItem>
          ))}
        </EuiFlexGroup>
      )}
    </div>
  );
}
