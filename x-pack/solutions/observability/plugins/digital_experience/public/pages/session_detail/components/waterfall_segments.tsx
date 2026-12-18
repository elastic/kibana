/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import type { KeyboardEvent } from 'react';
import { css } from '@emotion/react';
import type { UseEuiTheme } from '@elastic/eui';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import type { SessionPageVisit } from '../../../../common/sessions';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, SESSIONS_EBT_ELEMENTS } from '../../../ebt_constants';
import { formatSessionDuration } from '../../../utils/format_session_duration';
import { steppedVisibleVisit } from '../utils/journey_navigation';
import type { VisitStep } from '../utils/journey_navigation';
import type { SessionWaterfallLayout } from '../utils/session_timeline';
import { anchorStyle } from './waterfall_shared';

const componentStyles = {
  // The tooltip anchors are positioned on the bar (`anchorStyle`), so tooltips point at them;
  // segments fill their anchor.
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
};

const STEPS_BY_KEY: Record<string, VisitStep> = {
  ArrowLeft: 'previous',
  ArrowRight: 'next',
  Home: 'first',
  End: 'last',
};

/**
 * A button per page visit, for the keyboard: the pointer goes by where it is on the bar. They are
 * one stop in the tab order, however many there are: the arrow keys, Home and End move between the
 * visits that show, and Enter or Space goes to the one in focus.
 */
export function WaterfallSegments({
  layout,
  pageVisits,
  colors,
  visibleVisits,
  onSelectVisit,
}: {
  layout: SessionWaterfallLayout;
  pageVisits: SessionPageVisit[];
  colors: Map<string, string>;
  /** The visits a search leaves, which the others are dimmed to show; null when every visit shows. */
  visibleVisits: ReadonlySet<number> | null;
  onSelectVisit: (index: number) => void;
}) {
  const styles = useMemoCss(componentStyles);
  // The visit the tab stop is on: the one last in focus, if it still shows, else the first that does.
  const [focused, setFocused] = useState<number | null>(null);
  const tabStop =
    focused !== null && (visibleVisits === null || visibleVisits.has(focused))
      ? focused
      : steppedVisibleVisit(0, 'first', visibleVisits, pageVisits.length);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = STEPS_BY_KEY[event.key];
    if (!step) {
      return;
    }
    event.preventDefault();
    const target = steppedVisibleVisit(index, step, visibleVisits, pageVisits.length);
    event.currentTarget
      .closest('[data-test-subj="digitalExperienceSessionWaterfallBar"]')
      ?.querySelector<HTMLElement>(`[data-visit-index="${target}"]`)
      ?.focus();
  };

  return (
    <>
      {layout.segments.map(({ index, page, offsetPercent, widthPercent }) => {
        const visit = pageVisits[index];
        const label = i18n.translate('xpack.digitalExperience.sessionDetail.waterfall.visitLabel', {
          defaultMessage:
            '{page}: {duration}, {clicks, plural, one {# click} other {# clicks}}, {errors, plural, one {# error} other {# errors}}',
          values: {
            page,
            duration: formatSessionDuration(visit.durationMs),
            clicks: visit.clickCount,
            errors: visit.errorCount,
          },
        });
        return (
          <span
            key={index}
            style={anchorStyle({ left: `${offsetPercent}%`, width: `${widthPercent}%` })}
          >
            <button
              type="button"
              data-test-subj="digitalExperienceSessionWaterfallSegment"
              data-visit-index={index}
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SELECT_PAGE_VISIT,
                element: SESSIONS_EBT_ELEMENTS.WATERFALL_PAGE,
              })}
              aria-label={label}
              tabIndex={index === tabStop ? 0 : -1}
              css={styles.segment}
              style={{
                background: colors.get(page),
                ...(visibleVisits === null || visibleVisits.has(index) ? {} : { opacity: 0.2 }),
              }}
              onFocus={() => setFocused(index)}
              onKeyDown={(event) => onKeyDown(event, index)}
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
    </>
  );
}
