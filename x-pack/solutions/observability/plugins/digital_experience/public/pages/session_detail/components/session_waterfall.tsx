/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useRef, useState } from 'react';
import type { CSSProperties, MouseEvent, ReactNode, RefObject } from 'react';
import moment from 'moment-timezone';
import { createPortal } from 'react-dom';
import { css } from '@emotion/react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiPanel,
  EuiPortal,
  EuiText,
  EuiToolTip,
  euiPaletteColorBlind,
  useEuiTheme,
} from '@elastic/eui';
import type { UseEuiTheme } from '@elastic/eui';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import type { SessionPageVisit } from '../../../../common/sessions';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, SESSIONS_EBT_ELEMENTS } from '../../../ebt_constants';
import { WebVitalBadges } from '../../../components/web_vital_badges';
import { useFormatters } from '../../../hooks/use_formatters';
import { UNKNOWN_PAGE } from '../../../labels';
import { formatBytes } from '../../../utils/format_bytes';
import { formatSessionDuration } from '../../../utils/format_session_duration';
import { formatElapsed, frustrationLabelOf } from '../utils/visit_activity';
import type { VisibleRangeStore } from '../utils/visible_range';
import { ScrollHighlight } from './scroll_highlight';
import type { SessionWaterfallLayout, WaterfallMarker } from '../utils/session_timeline';
import { nearestVisibleVisit } from '../utils/journey_navigation';
import { formatOffset, visitIndexAtPercent } from '../utils/session_timeline';

const BAR_HEIGHT = 40;
const MARKER_HIT_WIDTH = 8;

/** Places a tooltip anchor on the bar, from its runtime offset and width. */
const anchorStyle = (position: CSSProperties): CSSProperties => ({
  position: 'absolute',
  top: 0,
  bottom: 0,
  minWidth: 3,
  ...position,
});

const markerStyle =
  (color: 'danger' | 'warning') =>
  ({ euiTheme }: UseEuiTheme) =>
    css({
      width: '100%',
      height: '100%',
      display: 'flex',
      justifyContent: 'center',
      '&::after': {
        content: '""',
        width: 2,
        background: euiTheme.colors[color],
        boxShadow: `0 0 0 1px ${euiTheme.colors.emptyShade}`,
      },
    });

const componentStyles = {
  bar: ({ euiTheme }: UseEuiTheme) =>
    css({
      position: 'relative',
      height: BAR_HEIGHT,
      borderRadius: euiTheme.border.radius.medium,
      background: euiTheme.colors.backgroundBaseSubdued,
      overflow: 'hidden',
    }),
  // The tooltip anchors are positioned on the bar (`anchorStyle`), so tooltips point at them;
  // segments and markers fill their anchor.
  segment: ({ euiTheme }: UseEuiTheme) =>
    css({
      display: 'block',
      width: '100%',
      height: '100%',
      padding: 0,
      border: 'none',
      borderRight: `1px solid ${euiTheme.colors.emptyShade}`,
      cursor: 'pointer',
      '&:hover, &:focus-visible': { filter: 'brightness(1.15)' },
    }),
  // A click anywhere on the bar goes to the visit there, so the bar is a target as wide as it is.
  clickableBar: css({ cursor: 'pointer' }),
  guide: ({ euiTheme }: UseEuiTheme) =>
    css({
      display: 'block',
      width: 1,
      height: '100%',
      // Under the pointer, so it must not take its clicks: it is drawn in the bar through a
      // portal, whose events go to the row under the bar, not to the bar.
      pointerEvents: 'none',
      background: euiTheme.colors.textParagraph,
    }),
  // A hit area wider than the 2px line, so the marker can be hovered and focused for its tooltip.
  errorMarker: markerStyle('danger'),
  frustrationMarker: markerStyle('warning'),
  swatch: ({ euiTheme }: UseEuiTheme) =>
    css({
      display: 'inline-block',
      width: euiTheme.size.s,
      height: euiTheme.size.s,
      borderRadius: euiTheme.border.radius.small,
      marginRight: euiTheme.size.xs,
    }),
};

/** A color per page, the same for each visit of the page, in order of first visit. */
export const pageColors = (pageVisits: SessionPageVisit[]): Map<string, string> => {
  const palette = euiPaletteColorBlind({ rotations: 2 });
  const colors = new Map<string, string>();
  for (const { page } of pageVisits) {
    // Every visit with no page shares one colour, as the waterfall gives them one label.
    const key = page ?? UNKNOWN_PAGE;
    if (!colors.has(key)) {
      colors.set(key, palette[colors.size % palette.length]);
    }
  }
  return colors;
};

/** A marker per event on the bar, each with a tooltip of its label. */
function Markers({
  markers,
  labelOf,
  variant,
  isDimmed,
  onSelect,
  'data-test-subj': dataTestSubj,
}: {
  markers: WaterfallMarker[];
  labelOf: (event: WaterfallMarker['event']) => string;
  variant: 'errorMarker' | 'frustrationMarker';
  /** Marks the ones a search leaves out, which are drawn faint. */
  isDimmed?: (marker: WaterfallMarker) => boolean;
  /** Goes to the visit the marker is in, by its own position, not the pointer's. */
  onSelect: (marker: WaterfallMarker) => void;
  'data-test-subj': string;
}) {
  const styles = useMemoCss(componentStyles);
  return (
    <>
      {markers.map((marker, index) => {
        const { offsetPercent, event } = marker;
        const label = labelOf(event);
        return (
          <EuiToolTip
            key={index}
            content={withJumpHint(label)}
            anchorProps={{
              style: anchorStyle({
                // Shifted back by the same share of its width, so it stays inside the bar,
                // which clips: centered mid-bar, flush with the end for a marker at 100%, as
                // errors often end a session.
                left: `${offsetPercent}%`,
                transform: `translateX(-${offsetPercent}%)`,
                width: MARKER_HIT_WIDTH,
                ...(isDimmed?.(marker) ? { opacity: 0.15 } : {}),
              }),
            }}
          >
            <span
              data-test-subj={dataTestSubj}
              data-waterfall-marker="true"
              // Focusable, so keyboard users get the details and can go to its visit too.
              tabIndex={0}
              role="button"
              aria-label={label}
              css={styles[variant]}
              onClick={(clickEvent) => {
                // The marker's hit area spans several visits on a dense bar: not the bar's click.
                clickEvent.stopPropagation();
                onSelect(marker);
              }}
              onKeyDown={(keyEvent) => {
                if (keyEvent.key === 'Enter' || keyEvent.key === ' ') {
                  keyEvent.preventDefault();
                  onSelect(marker);
                }
              }}
            />
          </EuiToolTip>
        );
      })}
    </>
  );
}

const pageOf = (visit: SessionPageVisit): string => visit.page ?? UNKNOWN_PAGE;

const JUMP_HINT = i18n.translate('xpack.digitalExperience.sessionDetail.waterfall.clickHint', {
  defaultMessage: 'Click to go to this visit',
});

/** A marker's tooltip: what it is, and that a click on it goes to its visit. */
const withJumpHint = (label: string): ReactNode => (
  <>
    {label}
    <br />
    {JUMP_HINT}
  </>
);

/** The position of the pointer on the bar, in percent of it; null when the bar has no width to say. */
const percentAt = (bar: HTMLElement, clientX: number): number | null => {
  const { left, width } = bar.getBoundingClientRect();
  return width > 0 ? Math.min(100, Math.max(0, ((clientX - left) / width) * 100)) : null;
};

/** One line of the tooltip: what it counts, and how many. */
function Fact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <>
      <span css={css({ opacity: 0.75 })}>{label}</span>
      <span>{value}</span>
    </>
  );
}

/**
 * What a click on the bar would go to, as the session counts it: the page and when, how long, what
 * the visit did and how it loaded. It is the visit the pointer is over, not the segment under it,
 * as the segments of a long session are narrower than the pointer.
 */
function VisitTooltip({
  visit,
  position,
  total,
  offsetMs,
  isNearest,
}: {
  visit: SessionPageVisit;
  position: number;
  total: number;
  offsetMs: number;
  /** The visit the pointer is over is left out by the search, and this is the nearest that is not. */
  isNearest: boolean;
}) {
  const { euiTheme } = useEuiTheme();
  const { formatDate } = useFormatters();
  const requests =
    visit.transferSize > 0
      ? i18n.translate('xpack.digitalExperience.sessionDetail.waterfall.tip.requestsWithSize', {
          defaultMessage: '{count} · {size}',
          values: { count: visit.requestCount, size: formatBytes(visit.transferSize) },
        })
      : String(visit.requestCount);
  return (
    <div
      data-test-subj="digitalExperienceWaterfallVisitTooltip"
      css={css({ textAlign: 'start', fontSize: euiTheme.size.m, lineHeight: 1.5 })}
    >
      <div
        css={css({
          fontFamily: euiTheme.font.familyCode,
          fontWeight: euiTheme.font.weight.bold,
          overflowWrap: 'anywhere',
        })}
      >
        {pageOf(visit)}
      </div>
      <div css={css({ opacity: 0.75 })}>
        {i18n.translate('xpack.digitalExperience.sessionDetail.waterfall.tip.position', {
          defaultMessage: 'Visit {position} of {total} · {offset} into the session',
          values: { position, total, offset: formatOffset(offsetMs) },
        })}
      </div>
      <div>
        {i18n.translate('xpack.digitalExperience.sessionDetail.waterfall.tip.when', {
          defaultMessage: '{startTime} for {duration}',
          values: {
            startTime: formatDate(visit.startTime),
            duration: formatSessionDuration(visit.durationMs),
          },
        })}
      </div>
      <EuiHorizontalRule margin="xs" />
      <div
        css={css({
          display: 'grid',
          gridTemplateColumns: 'max-content 1fr',
          columnGap: euiTheme.size.m,
        })}
      >
        <Fact
          label={i18n.translate('xpack.digitalExperience.sessionDetail.waterfall.tip.requests', {
            defaultMessage: 'Requests',
          })}
          value={
            visit.failedRequestCount > 0
              ? i18n.translate('xpack.digitalExperience.sessionDetail.waterfall.tip.failed', {
                  defaultMessage: '{requests} · {failed} failed',
                  values: { requests, failed: visit.failedRequestCount },
                })
              : requests
          }
        />
        <Fact
          label={i18n.translate('xpack.digitalExperience.sessionDetail.waterfall.tip.clicks', {
            defaultMessage: 'Clicks',
          })}
          value={visit.clickCount}
        />
        <Fact
          label={i18n.translate('xpack.digitalExperience.sessionDetail.waterfall.tip.errors', {
            defaultMessage: 'Errors',
          })}
          value={visit.errorCount}
        />
        <Fact
          label={i18n.translate('xpack.digitalExperience.sessionDetail.waterfall.tip.frustration', {
            defaultMessage: 'Frustration',
          })}
          value={visit.frustrationCount}
        />
        <Fact
          label={i18n.translate('xpack.digitalExperience.sessionDetail.waterfall.tip.load', {
            defaultMessage: 'Page load',
          })}
          value={
            visit.load === null
              ? i18n.translate('xpack.digitalExperience.sessionDetail.waterfall.tip.inApp', {
                  defaultMessage: 'In-app navigation',
                })
              : visit.load.loadMs === null
                ? '–'
                : formatElapsed(visit.load.loadMs)
          }
        />
      </div>
      <div css={css({ marginTop: euiTheme.size.xs })}>
        <WebVitalBadges webVitals={visit.webVitals} />
      </div>
      <EuiHorizontalRule margin="xs" />
      <div css={css({ opacity: 0.75 })}>
        {isNearest
          ? i18n.translate('xpack.digitalExperience.sessionDetail.waterfall.tip.nearest', {
              defaultMessage: 'No match here: a click goes to the nearest visit that matches',
            })
          : JUMP_HINT}
      </div>
    </div>
  );
}

const CARD_WIDTH_PX = 264;
/** About as tall as the card is, to know whether it fits under the bar. */
const CARD_HEIGHT_PX = 250;
const CARD_MARGIN_PX = 8;

/**
 * A card on the page that hangs from the pointer over the bar: under it, or over it where the
 * page ends too soon, and kept in the window. It does not take the pointer, so that it can't end
 * the hover it shows.
 */
function VisitCard({
  clientX,
  barTop,
  barBottom,
  children,
}: {
  clientX: number;
  barTop: number;
  barBottom: number;
  children: ReactNode;
}) {
  const { euiTheme } = useEuiTheme();
  const left = Math.min(
    Math.max(clientX - CARD_WIDTH_PX / 2, CARD_MARGIN_PX),
    window.innerWidth - CARD_WIDTH_PX - CARD_MARGIN_PX
  );
  const fitsBelow = barBottom + CARD_MARGIN_PX + CARD_HEIGHT_PX < window.innerHeight;
  return (
    <EuiPanel
      hasShadow
      paddingSize="s"
      role="tooltip"
      css={css({
        position: 'fixed',
        left,
        width: CARD_WIDTH_PX,
        // Over everything the page has, as a tooltip is.
        zIndex: euiTheme.levels.toast,
        pointerEvents: 'none',
        ...(fitsBelow
          ? { top: barBottom + CARD_MARGIN_PX }
          : { bottom: window.innerHeight - barTop + CARD_MARGIN_PX }),
      })}
    >
      {children}
    </EuiPanel>
  );
}

/**
 * Follows the pointer over the bar with a line, and a tooltip of the visit a click there goes to.
 * The line is drawn in the bar, the tooltip hangs from it, and the text takes the middle of the
 * row under it. Over an error or frustration marker the marker's own tooltip shows instead.
 */
function BarHover({
  bar,
  layout,
  pageVisits,
  visibleVisits,
}: {
  bar: RefObject<HTMLDivElement>;
  layout: SessionWaterfallLayout;
  pageVisits: SessionPageVisit[];
  visibleVisits: ReadonlySet<number> | null;
}) {
  const styles = useMemoCss(componentStyles);
  const [hover, setHover] = useState<{
    percent: number;
    index: number;
    pointedAt: number;
    overMarker: boolean;
    /** Where the pointer is on the screen, and the bar's top and bottom there, which the card hangs from. */
    clientX: number;
    barTop: number;
    barBottom: number;
  } | null>(null);
  const { segments, totalMs } = layout;

  useEffect(() => {
    const element = bar.current;
    if (!element) {
      return;
    }
    const onMove = (event: globalThis.MouseEvent) => {
      const percent = percentAt(element, event.clientX);
      const pointedAt = percent === null ? null : visitIndexAtPercent(segments, percent);
      // The visit a click goes to: the one there, or the nearest the search leaves.
      const index = pointedAt === null ? null : nearestVisibleVisit(pointedAt, visibleVisits);
      setHover(
        percent === null || pointedAt === null || index === null
          ? null
          : {
              percent,
              index,
              pointedAt,
              clientX: event.clientX,
              barTop: element.getBoundingClientRect().top,
              barBottom: element.getBoundingClientRect().bottom,
              overMarker:
                event.target instanceof Element &&
                !!event.target.closest('[data-waterfall-marker]'),
            }
      );
    };
    const onLeave = () => setHover(null);
    element.addEventListener('mousemove', onMove);
    element.addEventListener('mouseleave', onLeave);
    return () => {
      element.removeEventListener('mousemove', onMove);
      element.removeEventListener('mouseleave', onLeave);
    };
  }, [bar, segments, visibleVisits]);

  if (!hover) {
    return null;
  }
  return (
    <>
      {bar.current &&
        createPortal(
          <span
            css={styles.guide}
            data-test-subj="digitalExperienceWaterfallGuide"
            style={{ position: 'absolute', top: 0, left: `${hover.percent}%` }}
            aria-hidden={true}
          />,
          bar.current
        )}
      {!hover.overMarker && (
        <EuiPortal>
          <VisitCard clientX={hover.clientX} barTop={hover.barTop} barBottom={hover.barBottom}>
            <VisitTooltip
              visit={pageVisits[hover.index]}
              position={hover.index + 1}
              total={pageVisits.length}
              offsetMs={(hover.percent / 100) * totalMs}
              isNearest={hover.index !== hover.pointedAt}
            />
          </VisitCard>
        </EuiPortal>
      )}
    </>
  );
}

/** The day as a short month and day, in the order of the user's language, in the configured time zone. */
const shortDateOf = (ms: number, timeZone: string): string => {
  try {
    return new Intl.DateTimeFormat(i18n.getLocale(), {
      month: 'short',
      day: 'numeric',
      timeZone,
    }).format(ms);
  } catch {
    // A time zone or locale this browser doesn't know.
    return moment(ms).tz(timeZone).format('MMM D');
  }
};

/** A time on either side of the bar: the time of day, and the day under it, as a session can cross midnight. */
function TimeLabel({ valueMs, align }: { valueMs: number; align: 'start' | 'end' }) {
  const { timeZone } = useFormatters();
  return (
    <EuiText
      size="xs"
      textAlign={align === 'start' ? 'right' : 'left'}
      data-test-subj={`digitalExperienceTimeline${align === 'start' ? 'Start' : 'End'}`}
      css={css({ whiteSpace: 'nowrap', lineHeight: 1.3 })}
    >
      <div>{moment(valueMs).tz(timeZone).format('HH:mm:ss')}</div>
      <div css={css({ opacity: 0.7 })}>{shortDateOf(valueMs, timeZone)}</div>
    </EuiText>
  );
}

/** What each colour of the waterfall is a page of. */
export function TimelineLegend({ colors }: { colors: Map<string, string> }) {
  const styles = useMemoCss(componentStyles);
  return (
    <EuiFlexGroup
      gutterSize="m"
      wrap
      responsive={false}
      data-test-subj="digitalExperienceTimelineLegend"
    >
      {[...colors].map(([page, color]) => (
        <EuiFlexItem grow={false} key={page}>
          <EuiText size="xs" color="subdued">
            <span css={styles.swatch} style={{ background: color }} aria-hidden={true} />
            {page}
          </EuiText>
        </EuiFlexItem>
      ))}
    </EuiFlexGroup>
  );
}

/**
 * The session on one bar: a segment per page visit, as wide as the time spent on the page, and a
 * marker at each error and frustration signal. A click anywhere on the bar shows the visit at that
 * point in the journey, which a segment of a long session is too narrow to aim at.
 */
export function SessionWaterfall({
  layout,
  pageVisits,
  colors,
  visibleVisits,
  rangeStore,
  startTime,
  onSelectVisit,
}: {
  layout: SessionWaterfallLayout;
  pageVisits: SessionPageVisit[];
  colors: Map<string, string>;
  /** When the session started: the bar runs from it, for the length of the layout. */
  startTime: string;
  /** Where the page is scrolled to in the journey, which the bar highlights. */
  rangeStore: VisibleRangeStore;
  /** The visits a search leaves, which the others are dimmed to show; null when every visit shows. */
  visibleVisits: ReadonlySet<number> | null;
  onSelectVisit: (index: number) => void;
}) {
  const styles = useMemoCss(componentStyles);
  const barRef = useRef<HTMLDivElement>(null);
  // A session whose summary has no valid start has no times to put beside the bar.
  const startMs = Date.parse(startTime);
  const hasBounds = Number.isFinite(startMs);

  // The markers in the visits a search leaves out go faint, with their visits.
  const isDimmed =
    visibleVisits === null
      ? undefined
      : ({ offsetPercent }: WaterfallMarker) => {
          const index = visitIndexAtPercent(layout.segments, offsetPercent);
          return index !== null && !visibleVisits.has(index);
        };

  const selectAtPercent = (percent: number | null) => {
    const at = percent === null ? null : visitIndexAtPercent(layout.segments, percent);
    const index = at === null ? null : nearestVisibleVisit(at, visibleVisits);
    if (index !== null) {
      onSelectVisit(index);
    }
  };

  const selectAt = (event: MouseEvent<HTMLDivElement>) =>
    selectAtPercent(percentAt(event.currentTarget, event.clientX));

  const selectMarker = ({ offsetPercent }: WaterfallMarker) => selectAtPercent(offsetPercent);

  return (
    <div data-test-subj="digitalExperienceSessionWaterfall">
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        {hasBounds && (
          <EuiFlexItem grow={false}>
            <TimeLabel valueMs={startMs} align="start" />
          </EuiFlexItem>
        )}
        {/* Positioned, for the highlight that frames the bar: it reaches past what the bar clips. */}
        <EuiFlexItem css={css({ minWidth: 0, position: 'relative' })}>
          {/* The segments are buttons for the keyboard; the pointer goes by where it is on the bar. */}
          <div
            ref={barRef}
            role="presentation"
            css={[styles.bar, styles.clickableBar]}
            onClick={selectAt}
            data-test-subj="digitalExperienceSessionWaterfallBar"
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SELECT_PAGE_VISIT,
              element: SESSIONS_EBT_ELEMENTS.WATERFALL_PAGE,
            })}
          >
            {layout.segments.map(({ index, page, offsetPercent, widthPercent }) => {
              const visit = pageVisits[index];
              const label = i18n.translate(
                'xpack.digitalExperience.sessionDetail.waterfall.visitLabel',
                {
                  defaultMessage:
                    '{page}: {duration}, {clicks, plural, one {# click} other {# clicks}}, {errors, plural, one {# error} other {# errors}}',
                  values: {
                    page,
                    duration: formatSessionDuration(visit.durationMs),
                    clicks: visit.clickCount,
                    errors: visit.errorCount,
                  },
                }
              );
              return (
                <span
                  key={index}
                  style={anchorStyle({ left: `${offsetPercent}%`, width: `${widthPercent}%` })}
                >
                  <button
                    type="button"
                    data-test-subj="digitalExperienceSessionWaterfallSegment"
                    {...getEbtProps({
                      action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SELECT_PAGE_VISIT,
                      element: SESSIONS_EBT_ELEMENTS.WATERFALL_PAGE,
                    })}
                    aria-label={label}
                    css={styles.segment}
                    style={{
                      background: colors.get(page),
                      ...(visibleVisits === null || visibleVisits.has(index)
                        ? {}
                        : { opacity: 0.2 }),
                    }}
                    onClick={(event) => {
                      // A key press: a pointer click is the bar's, which goes by where it was.
                      if (event.detail === 0) {
                        event.stopPropagation();
                        onSelectVisit(index);
                      }
                    }}
                  />
                </span>
              );
            })}
            <Markers
              markers={layout.errorMarkers}
              labelOf={({ offsetMs, name, detail }) =>
                `${formatOffset(offsetMs)} ${name}${detail ? `: ${detail}` : ''}`
              }
              variant="errorMarker"
              isDimmed={isDimmed}
              onSelect={selectMarker}
              data-test-subj="digitalExperienceSessionWaterfallError"
            />
            <Markers
              markers={layout.frustrationMarkers}
              labelOf={(event) =>
                event.detail
                  ? i18n.translate(
                      'xpack.digitalExperience.sessionDetail.waterfall.frustrationLabel',
                      {
                        defaultMessage: '{label} on {selector}',
                        values: { label: frustrationLabelOf(event), selector: event.detail },
                      }
                    )
                  : frustrationLabelOf(event)
              }
              variant="frustrationMarker"
              isDimmed={isDimmed}
              onSelect={selectMarker}
              data-test-subj="digitalExperienceSessionWaterfallFrustration"
            />
          </div>
          <ScrollHighlight store={rangeStore} layout={layout} />
        </EuiFlexItem>
        {hasBounds && (
          <EuiFlexItem grow={false}>
            <TimeLabel valueMs={startMs + layout.totalMs} align="end" />
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      <BarHover
        bar={barRef}
        layout={layout}
        pageVisits={pageVisits}
        visibleVisits={visibleVisits}
      />
    </div>
  );
}
