/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useRef } from 'react';
import type { MouseEvent } from 'react';
import { css } from '@emotion/react';
import { EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import type { UseEuiTheme } from '@elastic/eui';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import type { SessionPageVisit } from '../../../../common/sessions';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, SESSIONS_EBT_ELEMENTS } from '../../../ebt_constants';
import { nearestVisibleVisit } from '../utils/journey_navigation';
import type { SessionWaterfallLayout, WaterfallMarker } from '../utils/session_timeline';
import { formatOffset, visitIndexAtPercent } from '../utils/session_timeline';
import { frustrationLabelOf } from '../utils/visit_activity';
import type { VisibleRangeStore } from '../utils/visible_range';
import { BarHover } from './bar_hover';
import { ScrollHighlight } from './scroll_highlight';
import { TimeLabel } from './timeline_time_label';
import { Markers } from './waterfall_markers';
import { WaterfallSegments } from './waterfall_segments';
import { BAR_HEIGHT, percentAt } from './waterfall_shared';

const componentStyles = {
  bar: ({ euiTheme }: UseEuiTheme) =>
    css({
      position: 'relative',
      height: BAR_HEIGHT,
      borderRadius: euiTheme.border.radius.medium,
      background: euiTheme.colors.backgroundBaseSubdued,
      overflow: 'hidden',
    }),
  // A click anywhere on the bar goes to the visit there, so the bar is a target as wide as it is.
  clickableBar: css({ cursor: 'pointer' }),
};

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
  showScrollPosition,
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
  /**
   * Whether to show where the page is scrolled to: only while the timeline sticks over the journey,
   * as at rest the frame reads as one more marker on the bar.
   */
  showScrollPosition: boolean;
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
        {/* Positioned, for the highlight drawn over the bar. */}
        <EuiFlexItem css={css({ minWidth: 0, position: 'relative' })}>
          {/* The segments are for the keyboard; the pointer goes by where it is on the bar. */}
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
            <WaterfallSegments
              layout={layout}
              pageVisits={pageVisits}
              colors={colors}
              visibleVisits={visibleVisits}
              onSelectVisit={onSelectVisit}
            />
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
          {showScrollPosition && <ScrollHighlight store={rangeStore} layout={layout} />}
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
