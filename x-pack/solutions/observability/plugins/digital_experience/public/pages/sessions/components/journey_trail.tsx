/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { css } from '@emotion/react';
import type { UseEuiTheme } from '@elastic/eui';
import { EuiBadge, EuiIcon, EuiToolTip } from '@elastic/eui';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';
import { i18n } from '@kbn/i18n';
import { EmptyCellValue } from '@kbn/shared-ux-column-presets';
import type { SessionSummary } from '../../../../common/sessions';
import { fitJourney } from '../../../utils/fit_journey';

const componentStyles = {
  root: css({ position: 'relative', minWidth: 0, width: '100%', overflow: 'hidden' }),
  trail: ({ euiTheme }: UseEuiTheme) =>
    css({
      display: 'flex',
      alignItems: 'center',
      gap: euiTheme.size.xs,
      minWidth: 0,
      overflow: 'hidden',
      whiteSpace: 'nowrap',
    }),
  // Only a step gives way, to an ellipsis, when even the first and the last don't fit.
  step: css({ display: 'flex', minWidth: '4em' }),
  fixed: css({ display: 'inline-flex', flexShrink: 0 }),
  measure: ({ euiTheme }: UseEuiTheme) =>
    css({
      position: 'absolute',
      visibility: 'hidden',
      pointerEvents: 'none',
      // As wide as the steps are in full, whatever the row: they are measured to fit the row.
      width: 'max-content',
      '& > *': { flexShrink: 0 },
      display: 'flex',
      alignItems: 'center',
      gap: euiTheme.size.xs,
      whiteSpace: 'nowrap',
      insetBlockStart: 0,
      insetInlineStart: 0,
    }),
  page: ({ euiTheme }: UseEuiTheme) =>
    css({
      display: 'inline-block',
      minWidth: 0,
      maxWidth: '24em',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      fontFamily: euiTheme.font.familyCode,
      fontSize: euiTheme.size.m,
      verticalAlign: 'middle',
    }),
};

export type JourneyIssueKind = 'jsError' | 'failedRequest' | 'frustration';

const ISSUE_LABELS: Record<JourneyIssueKind, string> = {
  jsError: i18n.translate('xpack.digitalExperience.sessions.journey.jsErrorIssue', {
    defaultMessage: 'JS error',
  }),
  failedRequest: i18n.translate('xpack.digitalExperience.sessions.journey.failedRequestIssue', {
    defaultMessage: 'Failed request',
  }),
  frustration: i18n.translate('xpack.digitalExperience.sessions.journey.frustrationIssue', {
    defaultMessage: 'Frustration',
  }),
};

export interface JourneyStep {
  page: string;
  issues: JourneyIssueKind[];
}

/** The pages of the journey, with the problems that happened on each; the exit page ends it. */
export const journeyStepsOf = ({
  journey,
  entryPage,
  exitPage,
  jsErrorPages,
  failedRequestPages,
  frustrationPages,
}: Pick<
  SessionSummary,
  'journey' | 'entryPage' | 'exitPage' | 'jsErrorPages' | 'failedRequestPages' | 'frustrationPages'
>): JourneyStep[] => {
  const pages = journey.length > 0 ? [...journey] : entryPage ? [entryPage] : [];
  // The journey lists each page once, at its first visit: the page the session ended on is added
  // when it is not already the last, as for a visit that returned to an earlier page.
  if (exitPage && pages.length > 0 && pages[pages.length - 1] !== exitPage) {
    pages.push(exitPage);
  }
  return pages.map((page) => ({
    page,
    issues: [
      ...(jsErrorPages.includes(page) ? (['jsError'] as const) : []),
      ...(failedRequestPages.includes(page) ? (['failedRequest'] as const) : []),
      ...(frustrationPages.includes(page) ? (['frustration'] as const) : []),
    ],
  }));
};

function Step({
  step: { page, issues },
  measure = false,
}: {
  step: JourneyStep;
  measure?: boolean;
}) {
  const styles = useMemoCss(componentStyles);
  const isMarked = issues.length > 0;
  const chip = (
    <EuiBadge
      color={isMarked ? 'danger' : 'hollow'}
      data-test-subj={measure ? undefined : 'digitalExperienceSessionJourneyStep'}
      data-marked={isMarked ? 'true' : undefined}
    >
      <span css={styles.page}>{page}</span>
    </EuiBadge>
  );
  if (!isMarked || measure) {
    return <span css={styles.step}>{chip}</span>;
  }
  return (
    <EuiToolTip
      display="block"
      anchorProps={{ css: styles.step }}
      content={i18n.translate('xpack.digitalExperience.sessions.journey.issuesOnPage', {
        defaultMessage: '{issues} on this page',
        values: { issues: issues.map((issue) => ISSUE_LABELS[issue]).join(', ') },
      })}
    >
      {chip}
    </EuiToolTip>
  );
}

const hiddenLabel = (count: number) =>
  i18n.translate('xpack.digitalExperience.sessions.journey.hiddenPagesLabel', {
    defaultMessage: '+{count}',
    values: { count },
  });

export function JourneyTrail({ steps }: { steps: JourneyStep[] }) {
  const styles = useMemoCss(componentStyles);
  const rootRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);
  const [sizes, setSizes] = useState<{ steps: number[]; separator: number; badge: number }>();
  const stepKey = steps.map(({ page }) => page).join('\u0000');

  useLayoutEffect(() => {
    const measure = measureRef.current;
    if (!measure) {
      return;
    }
    const [arrow, badge, ...stepElements] = Array.from(measure.children);
    const widthOf = (element: Element | undefined) => element?.getBoundingClientRect().width ?? 0;
    // Between two items sit the arrow and the gap on each of its sides.
    const gap = parseFloat(getComputedStyle(measure).columnGap) || 0;
    setSizes({
      steps: stepElements.map(widthOf),
      separator: widthOf(arrow) + 2 * gap,
      badge: widthOf(badge),
    });
  }, [stepKey]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === 'undefined') {
      return;
    }
    setAvailable(root.clientWidth);
    const observer = new ResizeObserver(() => setAvailable(root.clientWidth));
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  const markedSteps = useMemo(
    () => new Set(steps.flatMap(({ issues }, index) => (issues.length > 0 ? [index] : []))),
    [steps]
  );
  const visible = useMemo(
    () =>
      sizes && sizes.steps.length === steps.length
        ? fitJourney({
            stepWidths: sizes.steps,
            separatorWidth: sizes.separator,
            badgeWidth: sizes.badge,
            available,
            markedSteps,
          })
        : steps.map(() => true),
    [sizes, steps, available, markedSteps]
  );

  if (steps.length === 0) {
    return <EmptyCellValue />;
  }

  const full = steps.map(({ page }) => page).join(' → ');
  const arrow = (
    <span css={styles.fixed}>
      <EuiIcon type="sortRight" size="s" color="subdued" aria-hidden={true} />
    </span>
  );
  const items: React.ReactNode[] = [];
  steps.forEach((step, index) => {
    const isFirstRendered = items.length === 0;
    if (visible[index]) {
      if (!isFirstRendered) {
        items.push(<React.Fragment key={`arrow-${index}`}>{arrow}</React.Fragment>);
      }
      items.push(<Step key={`step-${index}`} step={step} />);
    } else if (index === 0 || visible[index - 1]) {
      const run = visible.slice(index).findIndex((isVisible) => isVisible);
      const hidden = run === -1 ? visible.length - index : run;
      if (!isFirstRendered) {
        items.push(<React.Fragment key={`arrow-${index}`}>{arrow}</React.Fragment>);
      }
      items.push(
        <span key={`hidden-${index}`} css={styles.fixed}>
          <EuiBadge color="hollow">{hiddenLabel(hidden)}</EuiBadge>
        </span>
      );
    }
  });

  return (
    <div ref={rootRef} css={styles.root}>
      <EuiToolTip
        display="block"
        content={i18n.translate('xpack.digitalExperience.sessions.journey.tooltip', {
          defaultMessage: 'Pages, in order of first visit: {pages}',
          values: { pages: full },
        })}
      >
        <span
          css={styles.trail}
          tabIndex={0}
          aria-label={full}
          data-test-subj="digitalExperienceSessionJourney"
        >
          {items}
        </span>
      </EuiToolTip>
      <div ref={measureRef} css={styles.measure} aria-hidden={true}>
        {arrow}
        <EuiBadge color="hollow">{hiddenLabel(99)}</EuiBadge>
        {steps.map((step, index) => (
          <Step key={`measure-${index}`} step={step} measure />
        ))}
      </div>
    </div>
  );
}
