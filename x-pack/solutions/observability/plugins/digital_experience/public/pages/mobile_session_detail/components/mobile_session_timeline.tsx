/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useRef, useState } from 'react';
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
import { i18n } from '@kbn/i18n';
import {
  MOBILE_SESSION_TIMELINE_KINDS,
  type MobileSessionSummary,
  type MobileSessionTimelineCounts,
  type MobileSessionTimelineEvent,
  type MobileSessionTimelineKind,
} from '../../../../common/mobile/sessions';
import type { Formatters } from '../../../hooks/use_formatters';
import { useTraceDiscoverHref, useTraceHref } from '../../../hooks/use_trace_href';
import { FREEZE_KIND_LABELS } from '../../../labels';
import { formatDurationMs } from '../../../utils/format_duration';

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

const formatOffset = (offsetMs: number): string => {
  if (offsetMs < 1000) {
    return `+${Math.round(offsetMs)} ms`;
  }
  const totalSeconds = offsetMs / 1000;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds - minutes * 60;
  if (minutes === 0) {
    return `+${seconds.toFixed(1)} s`;
  }
  return `+${minutes}:${seconds.toFixed(1).padStart(4, '0')}`;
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
              onClick={(ev: React.MouseEvent) => ev.stopPropagation()}
              data-test-subj="digitalExperienceMobileTraceDiscoverLink"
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
      onClick={(ev: React.MouseEvent) => ev.stopPropagation()}
      data-test-subj={
        apmHref ? 'digitalExperienceMobileTraceApmLink' : 'digitalExperienceMobileTraceDiscoverLink'
      }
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
  const [search, setSearch] = useState('');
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
  const [focusedIssueCursor, setFocusedIssueCursor] = useState<number>(-1);
  const rowRefs = useRef<Map<number, HTMLDivElement>>(new Map());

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

  const jumpToEvent = useCallback((originalIndex: number) => {
    setExpanded((prev) => ({ ...prev, [originalIndex]: true }));
    const node = rowRefs.current.get(originalIndex);
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, []);

  const stepIssue = useCallback(
    (delta: number) => {
      if (visibleIssueIndices.length === 0) return;
      const nextCursor =
        focusedIssueCursor < 0
          ? delta > 0
            ? 0
            : visibleIssueIndices.length - 1
          : (focusedIssueCursor + delta + visibleIssueIndices.length) % visibleIssueIndices.length;
      setFocusedIssueCursor(nextCursor);
      jumpToEvent(visibleIssueIndices[nextCursor]);
    },
    [focusedIssueCursor, jumpToEvent, visibleIssueIndices]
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
          <EuiFlexItem grow={false} css={{ inlineSize: 260 }}>
            <EuiFieldSearch
              compressed
              fullWidth
              placeholder={i18n.translate(
                'xpack.digitalExperience.mobileSessionDetail.timeline.searchPlaceholder',
                { defaultMessage: 'Search URLs, screens, errors, traces…' }
              )}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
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
              >
                {i18n.translate(
                  'xpack.digitalExperience.mobileSessionDetail.timeline.jumpToCrash',
                  { defaultMessage: 'Jump to crash' }
                )}
              </EuiButton>
            </EuiFlexItem>
          )}

          {visibleIssueIndices.length > 0 &&
            (() => {
              const prevIssueLabel = i18n.translate(
                'xpack.digitalExperience.mobileSessionDetail.timeline.prevIssue',
                { defaultMessage: 'Previous issue' }
              );
              const nextIssueLabel = i18n.translate(
                'xpack.digitalExperience.mobileSessionDetail.timeline.nextIssue',
                { defaultMessage: 'Next issue' }
              );
              return (
                <EuiFlexItem grow={false}>
                  <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
                    <EuiFlexItem grow={false}>
                      <EuiToolTip content={prevIssueLabel} disableScreenReaderOutput>
                        <EuiButtonIcon
                          data-test-subj="digitalExperienceMobileSessionTimelineButton"
                          size="xs"
                          iconType="chevronSingleUp"
                          aria-label={prevIssueLabel}
                          onClick={() => stepIssue(-1)}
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
                      <EuiToolTip content={nextIssueLabel} disableScreenReaderOutput>
                        <EuiButtonIcon
                          data-test-subj="digitalExperienceMobileSessionTimelineButton"
                          size="xs"
                          iconType="chevronSingleDown"
                          aria-label={nextIssueLabel}
                          onClick={() => stepIssue(1)}
                        />
                      </EuiToolTip>
                    </EuiFlexItem>
                  </EuiFlexGroup>
                </EuiFlexItem>
              );
            })()}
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
          iconType="list"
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
        <div css={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {visibleEvents.map(({ event, originalIndex }) => {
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
                          if ((ev.target as HTMLElement).closest('[data-timeline-detail]')) return;
                          toggleExpanded(originalIndex);
                        }
                      : undefined
                  }
                >
                  <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
                    <EuiFlexItem grow={false} css={{ minInlineSize: 72 }}>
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

                    {hasExpandableDetails &&
                      (() => {
                        const toggleLabel = isOpen
                          ? i18n.translate(
                              'xpack.digitalExperience.mobileSessionDetail.timeline.collapse',
                              { defaultMessage: 'Collapse event details' }
                            )
                          : i18n.translate(
                              'xpack.digitalExperience.mobileSessionDetail.timeline.expand',
                              { defaultMessage: 'Expand event details' }
                            );
                        return (
                          <EuiFlexItem grow={false}>
                            <EuiToolTip content={toggleLabel} disableScreenReaderOutput>
                              <EuiButtonIcon
                                data-test-subj="digitalExperienceMobileSessionTimelineButton"
                                size="xs"
                                iconType={isOpen ? 'chevronSingleDown' : 'chevronSingleRight'}
                                aria-label={toggleLabel}
                                onClick={(ev: React.MouseEvent) => {
                                  ev.stopPropagation();
                                  toggleExpanded(originalIndex);
                                }}
                              />
                            </EuiToolTip>
                          </EuiFlexItem>
                        );
                      })()}
                  </EuiFlexGroup>

                  {isOpen && hasExpandableDetails && (
                    <div
                      css={{ marginBlockStart: 10 }}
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
        </div>
      )}
    </div>
  );
}
