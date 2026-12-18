/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiCodeBlock,
  EuiDescriptionList,
  EuiEmptyPrompt,
  EuiFieldSearch,
  EuiFilterButton,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import {
  MOBILE_SESSION_TIMELINE_KINDS,
  type MobileSessionSummary,
  type MobileSessionTimelineCounts,
  type MobileSessionTimelineEvent,
  type MobileSessionTimelineKind,
} from '../../../../common/mobile/sessions';
import {
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
  MOBILE_SESSIONS_EBT_ELEMENTS,
} from '../../../ebt_constants';
import type { Formatters } from '../../../hooks/use_formatters';
import { useTraceDiscoverHref, useTraceHref } from '../../../hooks/use_trace_href';
import { useDebouncedText } from '../../../hooks/use_debounced_text';
import { FREEZE_KIND_LABELS } from '../../../labels';
import { formatDurationMs } from '../../../utils/format_duration';
import { formatOffset } from '../../session_detail/utils/session_timeline';

const KIND_LABELS: Record<MobileSessionTimelineKind, string> = {
  crash: i18n.translate('xpack.digitalExperience.mobileSessionDetail.kind.crash', {
    defaultMessage: 'Crashes',
  }),
  freeze: i18n.translate('xpack.digitalExperience.mobileSessionDetail.kind.freeze', {
    defaultMessage: 'ANR / Hangs',
  }),
  error: i18n.translate('xpack.digitalExperience.mobileSessionDetail.kind.error', {
    defaultMessage: 'Errors',
  }),
  request: i18n.translate('xpack.digitalExperience.mobileSessionDetail.kind.request', {
    defaultMessage: 'HTTP requests',
  }),
  screen: i18n.translate('xpack.digitalExperience.mobileSessionDetail.kind.screen', {
    defaultMessage: 'Screens',
  }),
  tap: i18n.translate('xpack.digitalExperience.mobileSessionDetail.kind.tap', {
    defaultMessage: 'Taps',
  }),
  log: i18n.translate('xpack.digitalExperience.mobileSessionDetail.kind.log', {
    defaultMessage: 'Logs',
  }),
};

const KIND_BADGE_LABELS: Record<MobileSessionTimelineKind, string> = {
  crash: i18n.translate('xpack.digitalExperience.mobileSessionDetail.timeline.badge.crash', {
    defaultMessage: 'Crash',
  }),
  freeze: i18n.translate('xpack.digitalExperience.mobileSessionDetail.timeline.badge.freeze', {
    defaultMessage: 'Freeze',
  }),
  error: i18n.translate('xpack.digitalExperience.mobileSessionDetail.timeline.badge.error', {
    defaultMessage: 'Error',
  }),
  request: i18n.translate('xpack.digitalExperience.mobileSessionDetail.timeline.badge.request', {
    defaultMessage: 'HTTP',
  }),
  screen: i18n.translate('xpack.digitalExperience.mobileSessionDetail.timeline.badge.screen', {
    defaultMessage: 'Screen',
  }),
  tap: i18n.translate('xpack.digitalExperience.mobileSessionDetail.timeline.badge.tap', {
    defaultMessage: 'Tap',
  }),
  log: i18n.translate('xpack.digitalExperience.mobileSessionDetail.timeline.badge.log', {
    defaultMessage: 'Log',
  }),
};

const PREVIOUS_ISSUE_LABEL = i18n.translate(
  'xpack.digitalExperience.mobileSessionDetail.timeline.prevIssue',
  { defaultMessage: 'Previous issue' }
);
const NEXT_ISSUE_LABEL = i18n.translate(
  'xpack.digitalExperience.mobileSessionDetail.timeline.nextIssue',
  { defaultMessage: 'Next issue' }
);
const EXPAND_LABEL = i18n.translate('xpack.digitalExperience.mobileSessionDetail.timeline.expand', {
  defaultMessage: 'Expand event details',
});
const COLLAPSE_LABEL = i18n.translate(
  'xpack.digitalExperience.mobileSessionDetail.timeline.collapse',
  { defaultMessage: 'Collapse event details' }
);

/** How many events the timeline lists before "Show more": a session can have a thousand. */
const EVENTS_PER_PAGE = 200;

const badgeColorOf = (
  event: MobileSessionTimelineEvent
): 'danger' | 'warning' | 'primary' | 'hollow' => {
  switch (event.kind) {
    case 'crash':
      return 'danger';
    case 'freeze':
    case 'error':
      return 'warning';
    case 'request':
      return event.failed ? 'danger' : 'hollow';
    case 'screen':
      return 'primary';
    default:
      return 'hollow';
  }
};

const isIssueEvent = (event: MobileSessionTimelineEvent): boolean =>
  event.kind === 'crash' ||
  event.kind === 'freeze' ||
  event.kind === 'error' ||
  (event.kind === 'request' && event.failed);

const matchesSearch = (event: MobileSessionTimelineEvent, needle: string): boolean => {
  if (!needle) return true;
  const fields = [
    event.name,
    event.page,
    event.detail,
    event.stacktrace,
    event.traceId,
    event.severity,
    event.statusCode !== null ? String(event.statusCode) : null,
  ];
  return fields.some((field) => field?.toLowerCase().includes(needle));
};

function RequestTraceAction({
  event,
  cluster,
}: {
  event: MobileSessionTimelineEvent;
  cluster: string | null;
}) {
  const traceHref = useTraceHref();
  const traceDiscoverHref = useTraceDiscoverHref();

  if (event.kind !== 'request' || !event.traceId) {
    return null;
  }

  const requestMeta = {
    startTime: event.timestamp,
    durationMs: event.durationMs ?? 0,
    traceIndices: event.traceIndices,
    cluster: cluster ?? undefined,
  };
  const apmHref =
    event.openableInApm !== false && !cluster ? traceHref(event.traceId, requestMeta) : undefined;
  const discoverHref = traceDiscoverHref(event.traceId, requestMeta);

  if (event.backendSpanCount === 0) {
    return (
      <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued" data-test-subj="digitalExperienceMobileTraceNoBackend">
            {i18n.translate('xpack.digitalExperience.mobileSessionDetail.trace.noBackendSpans', {
              defaultMessage: 'No backend spans',
            })}
          </EuiText>
        </EuiFlexItem>
        {discoverHref && (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="xs"
              iconType="discoverApp"
              href={discoverHref}
              data-test-subj="digitalExperienceMobileTraceDiscoverLink"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.OPEN_IN_DISCOVER,
                element: MOBILE_SESSIONS_EBT_ELEMENTS.TIMELINE_TRACE,
              })}
            >
              {i18n.translate('xpack.digitalExperience.mobileSessionDetail.trace.openDiscover', {
                defaultMessage: 'Trace in Discover',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
    );
  }

  const href = apmHref ?? discoverHref;
  if (!href) {
    return null;
  }

  const label =
    event.backendSpanCount !== undefined
      ? apmHref
        ? i18n.translate('xpack.digitalExperience.mobileSessionDetail.trace.viewInApmCount', {
            defaultMessage: 'View trace ({count} backend spans)',
            values: { count: event.backendSpanCount },
          })
        : i18n.translate('xpack.digitalExperience.mobileSessionDetail.trace.viewInDiscoverCount', {
            defaultMessage: 'Trace in Discover ({count} backend spans)',
            values: { count: event.backendSpanCount },
          })
      : apmHref
        ? i18n.translate('xpack.digitalExperience.mobileSessionDetail.trace.viewInApm', {
            defaultMessage: 'View trace',
          })
        : i18n.translate('xpack.digitalExperience.mobileSessionDetail.trace.viewInDiscover', {
            defaultMessage: 'Trace in Discover',
          });

  return (
    <EuiButtonEmpty
      size="xs"
      iconType={apmHref ? 'chartWaterfall' : 'discoverApp'}
      href={href}
      data-test-subj={
        apmHref ? 'digitalExperienceMobileTraceApmLink' : 'digitalExperienceMobileTraceDiscoverLink'
      }
      {...getEbtProps({
        action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_TRACE,
        element: MOBILE_SESSIONS_EBT_ELEMENTS.TIMELINE_TRACE,
      })}
    >
      {label}
    </EuiButtonEmpty>
  );
}

export function MobileSessionTimeline({
  session,
  events,
  counts,
  formatters,
}: {
  session: MobileSessionSummary;
  events: MobileSessionTimelineEvent[];
  counts: MobileSessionTimelineCounts;
  formatters: Formatters;
}) {
  const { euiTheme } = useEuiTheme();
  const [selectedKinds, setSelectedKinds] = useState<MobileSessionTimelineKind[]>([]);
  const [issuesOnly, setIssuesOnly] = useState(false);
  // The search that filters the events, set once the user pauses typing: the field's own text
  // changes per key.
  const [search, setSearch] = useState('');
  const [searchText, setSearchText] = useDebouncedText(search, setSearch);
  const [expanded, setExpanded] = useState<Record<number, boolean>>(() => {
    // Auto-expand crashes so stack traces are immediately visible on investigation.
    const initial: Record<number, boolean> = {};
    events.forEach((event, index) => {
      if (event.kind === 'crash') {
        initial[index] = true;
      }
    });
    return initial;
  });
  // The issue the arrows last moved to, by its index in the events: a filter that hides it ends the
  // stepping, rather than leaving a position the filtered issues don't have.
  const [focusedIssue, setFocusedIssue] = useState<number>();
  const [shownCount, setShownCount] = useState(EVENTS_PER_PAGE);
  const rowRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const pendingScroll = useRef<number>();

  const toggleKind = useCallback((kind: MobileSessionTimelineKind) => {
    setSelectedKinds((prev) =>
      prev.includes(kind) ? prev.filter((item) => item !== kind) : [...prev, kind]
    );
  }, []);

  const toggleExpanded = useCallback((index: number) => {
    setExpanded((prev) => ({ ...prev, [index]: !prev[index] }));
  }, []);

  const indexedEvents = useMemo(
    () => events.map((event, originalIndex) => ({ event, originalIndex })),
    [events]
  );

  const visibleEvents = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return indexedEvents.filter(({ event }) => {
      if (issuesOnly && !isIssueEvent(event)) return false;
      if (selectedKinds.length > 0 && !selectedKinds.includes(event.kind)) return false;
      return matchesSearch(event, needle);
    });
  }, [indexedEvents, issuesOnly, selectedKinds, search]);

  const visibleIssueIndices = useMemo(
    () =>
      visibleEvents
        .filter(({ event }) => isIssueEvent(event))
        .map(({ originalIndex }) => originalIndex),
    [visibleEvents]
  );

  const firstCrashIndex = useMemo(
    () => visibleEvents.find(({ event }) => event.kind === 'crash')?.originalIndex ?? -1,
    [visibleEvents]
  );

  const focusedIssueCursor =
    focusedIssue === undefined ? -1 : visibleIssueIndices.indexOf(focusedIssue);

  // Opens an event and scrolls to it, once its row is listed: one past the events shown is added.
  const jumpToEvent = useCallback(
    (originalIndex: number) => {
      setExpanded((prev) => ({ ...prev, [originalIndex]: true }));
      const position = visibleEvents.findIndex(
        (visible) => visible.originalIndex === originalIndex
      );
      setShownCount((count) => Math.max(count, position + 1));
      pendingScroll.current = originalIndex;
    },
    [visibleEvents]
  );

  useEffect(() => {
    const index = pendingScroll.current;
    const node = index === undefined ? undefined : rowRefs.current.get(index);
    if (node) {
      pendingScroll.current = undefined;
      if (typeof node.scrollIntoView === 'function') {
        node.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  });

  const stepIssue = useCallback(
    (delta: number) => {
      const count = visibleIssueIndices.length;
      if (count === 0) return;
      const next =
        focusedIssueCursor < 0
          ? delta > 0
            ? 0
            : count - 1
          : (focusedIssueCursor + delta + count) % count;
      setFocusedIssue(visibleIssueIndices[next]);
      jumpToEvent(visibleIssueIndices[next]);
    },
    [focusedIssueCursor, jumpToEvent, visibleIssueIndices]
  );

  const listedEvents = useMemo(
    () => visibleEvents.slice(0, shownCount),
    [visibleEvents, shownCount]
  );

  const hasFilters = selectedKinds.length > 0 || issuesOnly || search.trim().length > 0;

  return (
    <div data-test-subj="digitalExperienceMobileSessionTimeline">
      <EuiPanel
        paddingSize="s"
        hasBorder
        hasShadow={false}
        css={{ position: 'sticky', insetBlockStart: 0, zIndex: 2 }}
      >
        <EuiFlexGroup alignItems="center" gutterSize="s" responsive wrap>
          <EuiFlexItem grow={false} css={{ inlineSize: euiTheme.base * 16 }}>
            <EuiFieldSearch
              compressed
              fullWidth
              placeholder={i18n.translate(
                'xpack.digitalExperience.mobileSessionDetail.timeline.searchPlaceholder',
                { defaultMessage: 'Search URLs, screens, errors, traces…' }
              )}
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
              isClearable
              data-test-subj="digitalExperienceMobileTimelineSearch"
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiSwitch
              compressed
              label={i18n.translate(
                'xpack.digitalExperience.mobileSessionDetail.timeline.issuesOnlyLabel',
                { defaultMessage: 'Issues only' }
              )}
              checked={issuesOnly}
              onChange={(event) => setIssuesOnly(event.target.checked)}
              data-test-subj="digitalExperienceMobileTimelineIssuesOnly"
            />
          </EuiFlexItem>

          {firstCrashIndex >= 0 && (
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                color="danger"
                iconType="bug"
                onClick={() => jumpToEvent(firstCrashIndex)}
                data-test-subj="digitalExperienceMobileTimelineJumpCrash"
                {...getEbtProps({
                  action: DIGITAL_EXPERIENCE_EBT_ACTIONS.JUMP_IN_JOURNEY,
                  element: MOBILE_SESSIONS_EBT_ELEMENTS.TIMELINE_JUMP_TO_CRASH,
                })}
              >
                {i18n.translate(
                  'xpack.digitalExperience.mobileSessionDetail.timeline.jumpToCrash',
                  { defaultMessage: 'Jump to crash' }
                )}
              </EuiButton>
            </EuiFlexItem>
          )}

          {visibleIssueIndices.length > 0 && (
            <EuiFlexItem grow={false}>
              <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
                <EuiFlexItem grow={false}>
                  <EuiToolTip content={PREVIOUS_ISSUE_LABEL} disableScreenReaderOutput>
                    <EuiButtonIcon
                      data-test-subj="digitalExperienceMobileTimelinePrevIssue"
                      size="xs"
                      iconType="chevronSingleUp"
                      aria-label={PREVIOUS_ISSUE_LABEL}
                      onClick={() => stepIssue(-1)}
                      {...getEbtProps({
                        action: DIGITAL_EXPERIENCE_EBT_ACTIONS.STEP_ISSUE,
                        element: MOBILE_SESSIONS_EBT_ELEMENTS.TIMELINE_PREVIOUS_ISSUE,
                      })}
                    />
                  </EuiToolTip>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiText size="xs" color="subdued">
                    {focusedIssueCursor >= 0
                      ? `${focusedIssueCursor + 1} / ${visibleIssueIndices.length}`
                      : i18n.translate(
                          'xpack.digitalExperience.mobileSessionDetail.timeline.issueCount',
                          {
                            defaultMessage: '{count, plural, one {# issue} other {# issues}}',
                            values: { count: visibleIssueIndices.length },
                          }
                        )}
                  </EuiText>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiToolTip content={NEXT_ISSUE_LABEL} disableScreenReaderOutput>
                    <EuiButtonIcon
                      data-test-subj="digitalExperienceMobileTimelineNextIssue"
                      size="xs"
                      iconType="chevronSingleDown"
                      aria-label={NEXT_ISSUE_LABEL}
                      onClick={() => stepIssue(1)}
                      {...getEbtProps({
                        action: DIGITAL_EXPERIENCE_EBT_ACTIONS.STEP_ISSUE,
                        element: MOBILE_SESSIONS_EBT_ELEMENTS.TIMELINE_NEXT_ISSUE,
                      })}
                    />
                  </EuiToolTip>
                </EuiFlexItem>
              </EuiFlexGroup>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>

        <EuiSpacer size="xs" />

        <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false} wrap>
          {MOBILE_SESSION_TIMELINE_KINDS.map((kind) => {
            const count = counts[kind];
            const active = selectedKinds.includes(kind);
            return (
              <EuiFlexItem key={kind} grow={false}>
                <EuiFilterButton
                  hasActiveFilters={active}
                  numFilters={count}
                  onClick={() => toggleKind(kind)}
                  isDisabled={count === 0 && !active}
                  data-test-subj={`digitalExperienceMobileTimelineFilter-${kind}`}
                  {...getEbtProps({
                    action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
                    element: MOBILE_SESSIONS_EBT_ELEMENTS.TIMELINE_KIND_FILTER,
                  })}
                >
                  {KIND_LABELS[kind]}
                </EuiFilterButton>
              </EuiFlexItem>
            );
          })}
          {hasFilters && (
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                data-test-subj="digitalExperienceMobileSessionTimelineClearButton"
                {...getEbtProps({
                  action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CLEAR_FILTERS,
                  element: MOBILE_SESSIONS_EBT_ELEMENTS.TIMELINE_CLEAR_FILTERS,
                })}
                size="xs"
                onClick={() => {
                  setSelectedKinds([]);
                  setIssuesOnly(false);
                  setSearch('');
                }}
              >
                {i18n.translate('xpack.digitalExperience.mobileSessionDetail.timeline.clear', {
                  defaultMessage: 'Clear',
                })}
              </EuiButtonEmpty>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      </EuiPanel>

      <EuiSpacer size="s" />

      {visibleEvents.length === 0 ? (
        <EuiEmptyPrompt
          iconType="listBullet"
          title={
            <h4>
              {hasFilters
                ? i18n.translate(
                    'xpack.digitalExperience.mobileSessionDetail.timeline.emptyFiltered',
                    { defaultMessage: 'No events match your timeline filters' }
                  )
                : i18n.translate('xpack.digitalExperience.mobileSessionDetail.timeline.empty', {
                    defaultMessage: 'No timeline events recorded for this session',
                  })}
            </h4>
          }
          actions={
            hasFilters ? (
              <EuiButton
                data-test-subj="digitalExperienceMobileSessionTimelineResetTimelineFiltersButton"
                {...getEbtProps({
                  action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CLEAR_FILTERS,
                  element: MOBILE_SESSIONS_EBT_ELEMENTS.TIMELINE_CLEAR_FILTERS,
                })}
                size="s"
                onClick={() => {
                  setSelectedKinds([]);
                  setIssuesOnly(false);
                  setSearch('');
                }}
              >
                {i18n.translate(
                  'xpack.digitalExperience.mobileSessionDetail.timeline.resetFilters',
                  { defaultMessage: 'Reset timeline filters' }
                )}
              </EuiButton>
            ) : undefined
          }
        />
      ) : (
        <div css={{ display: 'flex', flexDirection: 'column', gap: euiTheme.size.s }}>
          {listedEvents.map(({ event, originalIndex }) => {
            const isOpen = Boolean(expanded[originalIndex]);
            const hasExpandableDetails = Boolean(
              event.detail ||
              event.stacktrace ||
              event.traceId ||
              event.reportedAt ||
              event.thresholdMs !== null ||
              event.fatal !== null
            );
            const badgeLabel =
              event.kind === 'freeze' && event.freezeKind
                ? FREEZE_KIND_LABELS[event.freezeKind]
                : KIND_BADGE_LABELS[event.kind];

            return (
              <div
                key={`${event.timestamp}-${event.kind}-${originalIndex}`}
                ref={(node) => {
                  if (node) rowRefs.current.set(originalIndex, node);
                  else rowRefs.current.delete(originalIndex);
                }}
                data-test-subj={`digitalExperienceMobileTimelineEvent-${event.kind}`}
              >
                <EuiPanel
                  // A div, not the button a panel with `onClick` renders by default: the row holds
                  // links, buttons and a copyable stack trace, and the chevron is its keyboard control.
                  element="div"
                  {...getEbtProps({
                    action: DIGITAL_EXPERIENCE_EBT_ACTIONS.EXPAND_ACTIVITY,
                    element: MOBILE_SESSIONS_EBT_ELEMENTS.TIMELINE_EVENT,
                  })}
                  paddingSize="s"
                  hasBorder
                  hasShadow={false}
                  css={{
                    borderInlineStartWidth: isIssueEvent(event) ? 3 : 1,
                    borderInlineStartColor:
                      event.kind === 'crash' || (event.kind === 'request' && event.failed)
                        ? euiTheme.colors.danger
                        : event.kind === 'freeze' || event.kind === 'error'
                          ? euiTheme.colors.warning
                          : undefined,
                    cursor: hasExpandableDetails ? 'pointer' : 'default',
                  }}
                  onClick={
                    hasExpandableDetails
                      ? (ev: React.MouseEvent) => {
                          // A link or button in the row does its own, and the details are for selecting text.
                          if (
                            (ev.target as HTMLElement).closest('a, button, [data-timeline-detail]')
                          ) {
                            return;
                          }
                          toggleExpanded(originalIndex);
                        }
                      : undefined
                  }
                >
                  <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
                    <EuiFlexItem grow={false} css={{ minInlineSize: euiTheme.size.xxxl }}>
                      <EuiToolTip content={formatters.formatDate(event.timestamp)}>
                        <EuiText size="xs" color="subdued" tabIndex={0}>
                          <code>{formatOffset(event.offsetMs)}</code>
                        </EuiText>
                      </EuiToolTip>
                    </EuiFlexItem>

                    <EuiFlexItem grow={false}>
                      <EuiBadge color={badgeColorOf(event)}>{badgeLabel}</EuiBadge>
                    </EuiFlexItem>

                    <EuiFlexItem css={{ minInlineSize: 0 }}>
                      <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false} wrap>
                        <EuiFlexItem grow={false}>
                          <EuiText size="s">
                            <strong>{event.name}</strong>
                          </EuiText>
                        </EuiFlexItem>
                        {event.detail && (
                          <EuiFlexItem css={{ minInlineSize: 0 }}>
                            <EuiText size="xs" color="subdued">
                              <span className="eui-textTruncate" title={event.detail}>
                                {event.detail}
                              </span>
                            </EuiText>
                          </EuiFlexItem>
                        )}
                      </EuiFlexGroup>
                    </EuiFlexItem>

                    {event.page && (
                      <EuiFlexItem grow={false}>
                        <EuiBadge color="hollow">{event.page}</EuiBadge>
                      </EuiFlexItem>
                    )}

                    {event.statusCode !== null && (
                      <EuiFlexItem grow={false}>
                        <EuiBadge color={event.failed ? 'danger' : 'hollow'}>
                          {event.statusCode}
                        </EuiBadge>
                      </EuiFlexItem>
                    )}

                    {event.durationMs !== null && (
                      <EuiFlexItem grow={false}>
                        <EuiText size="xs" color="subdued">
                          {formatDurationMs(event.durationMs)}
                        </EuiText>
                      </EuiFlexItem>
                    )}

                    {event.reportedAt && (
                      <EuiFlexItem grow={false}>
                        <EuiToolTip
                          content={i18n.translate(
                            'xpack.digitalExperience.mobileSessionDetail.timeline.reportedLaterTooltip',
                            {
                              defaultMessage: 'Exported on next launch at {time}',
                              values: { time: formatters.formatDate(event.reportedAt) },
                            }
                          )}
                        >
                          <EuiBadge color="hollow" tabIndex={0}>
                            {i18n.translate(
                              'xpack.digitalExperience.mobileSessionDetail.timeline.reportedLaterBadge',
                              { defaultMessage: 'Reported later' }
                            )}
                          </EuiBadge>
                        </EuiToolTip>
                      </EuiFlexItem>
                    )}

                    {event.kind === 'request' && event.traceId && (
                      <EuiFlexItem grow={false}>
                        <RequestTraceAction event={event} cluster={session.cluster} />
                      </EuiFlexItem>
                    )}

                    {hasExpandableDetails && (
                      <EuiFlexItem grow={false}>
                        <EuiToolTip
                          content={isOpen ? COLLAPSE_LABEL : EXPAND_LABEL}
                          disableScreenReaderOutput
                        >
                          <EuiButtonIcon
                            data-test-subj="digitalExperienceMobileTimelineEventToggle"
                            {...getEbtProps({
                              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.EXPAND_ACTIVITY,
                              element: MOBILE_SESSIONS_EBT_ELEMENTS.TIMELINE_EVENT,
                            })}
                            size="xs"
                            iconType={isOpen ? 'chevronSingleDown' : 'chevronSingleRight'}
                            aria-label={isOpen ? COLLAPSE_LABEL : EXPAND_LABEL}
                            onClick={() => toggleExpanded(originalIndex)}
                          />
                        </EuiToolTip>
                      </EuiFlexItem>
                    )}
                  </EuiFlexGroup>

                  {isOpen && hasExpandableDetails && (
                    <div
                      css={{ marginBlockStart: euiTheme.size.s }}
                      data-timeline-detail="true"
                      data-test-subj={`digitalExperienceMobileTimelineEventDetail-${originalIndex}`}
                    >
                      <EuiDescriptionList
                        type="inline"
                        compressed
                        listItems={[
                          {
                            title: i18n.translate(
                              'xpack.digitalExperience.mobileSessionDetail.timeline.occurredAt',
                              { defaultMessage: 'Occurred' }
                            ),
                            description: formatters.formatDate(event.timestamp),
                          },
                          ...(event.reportedAt
                            ? [
                                {
                                  title: i18n.translate(
                                    'xpack.digitalExperience.mobileSessionDetail.timeline.reportedAt',
                                    { defaultMessage: 'Reported' }
                                  ),
                                  description: formatters.formatDate(event.reportedAt),
                                },
                              ]
                            : []),
                          ...(event.thresholdMs !== null
                            ? [
                                {
                                  title: i18n.translate(
                                    'xpack.digitalExperience.mobileSessionDetail.timeline.threshold',
                                    { defaultMessage: 'Threshold' }
                                  ),
                                  description: formatDurationMs(event.thresholdMs),
                                },
                              ]
                            : []),
                          ...(event.fatal !== null
                            ? [
                                {
                                  title: i18n.translate(
                                    'xpack.digitalExperience.mobileSessionDetail.timeline.fatal',
                                    { defaultMessage: 'Fatal' }
                                  ),
                                  description: event.fatal
                                    ? i18n.translate(
                                        'xpack.digitalExperience.mobileSessionDetail.timeline.yes',
                                        { defaultMessage: 'Yes' }
                                      )
                                    : i18n.translate(
                                        'xpack.digitalExperience.mobileSessionDetail.timeline.no',
                                        { defaultMessage: 'No' }
                                      ),
                                },
                              ]
                            : []),
                          ...(event.traceId
                            ? [
                                {
                                  title: i18n.translate(
                                    'xpack.digitalExperience.mobileSessionDetail.timeline.traceId',
                                    { defaultMessage: 'Trace ID' }
                                  ),
                                  description: <code>{event.traceId}</code>,
                                },
                              ]
                            : []),
                          ...(event.detail
                            ? [
                                {
                                  title:
                                    event.kind === 'request'
                                      ? i18n.translate(
                                          'xpack.digitalExperience.mobileSessionDetail.timeline.url',
                                          { defaultMessage: 'URL' }
                                        )
                                      : i18n.translate(
                                          'xpack.digitalExperience.mobileSessionDetail.timeline.message',
                                          { defaultMessage: 'Message' }
                                        ),
                                  description: event.detail,
                                },
                              ]
                            : []),
                        ]}
                      />
                      {event.stacktrace && (
                        <>
                          <EuiSpacer size="s" />
                          <EuiCodeBlock
                            isCopyable
                            data-test-subj="digitalExperienceMobileTimelineStacktrace"
                          >
                            {event.stacktrace}
                          </EuiCodeBlock>
                        </>
                      )}
                    </div>
                  )}
                </EuiPanel>
              </div>
            );
          })}
          {visibleEvents.length > listedEvents.length && (
            <EuiFlexGroup justifyContent="center" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiButton
                  size="s"
                  onClick={() => setShownCount((count) => count + EVENTS_PER_PAGE)}
                  data-test-subj="digitalExperienceMobileTimelineShowMore"
                  {...getEbtProps({
                    action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SHOW_MORE,
                    element: MOBILE_SESSIONS_EBT_ELEMENTS.TIMELINE_SHOW_MORE,
                  })}
                >
                  {i18n.translate('xpack.digitalExperience.mobileSessionDetail.timeline.showMore', {
                    defaultMessage: 'Show {count} more of {remaining} events',
                    values: {
                      count: Math.min(EVENTS_PER_PAGE, visibleEvents.length - listedEvents.length),
                      remaining: visibleEvents.length - listedEvents.length,
                    },
                  })}
                </EuiButton>
              </EuiFlexItem>
            </EuiFlexGroup>
          )}
        </div>
      )}
    </div>
  );
}
