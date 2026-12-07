/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useState } from 'react';
import type { RefObject } from 'react';
import { createPortal } from 'react-dom';
import { css } from '@emotion/react';
import { EuiPortal } from '@elastic/eui';
import type { UseEuiTheme } from '@elastic/eui';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';
import type { SessionPageVisit } from '../../../../common/sessions';
import { nearestVisibleVisit } from '../utils/journey_navigation';
import type { SessionWaterfallLayout } from '../utils/session_timeline';
import { visitIndexAtPercent } from '../utils/session_timeline';
import { VisitCard, VisitTooltip } from './visit_tooltip';
import { percentAt } from './waterfall_shared';

const componentStyles = {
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
};

/**
 * Follows the pointer over the bar with a line, and a tooltip of the visit a click there goes to.
 * The line is drawn in the bar, the tooltip hangs from it, and the text takes the middle of the
 * row under it. Over an error or frustration marker the marker's own tooltip shows instead.
 */
export function BarHover({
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
