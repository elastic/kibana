/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useId } from 'react';
import { css } from '@emotion/react';
import type { UseEuiTheme } from '@elastic/eui';
import { EuiIcon, EuiTextColor } from '@elastic/eui';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { EmptyCellValue } from '@kbn/shared-ux-column-presets';
import { SESSIONS_JOURNEY_SIZE, type SessionSummary } from '../../../../common/sessions';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, SESSIONS_EBT_ELEMENTS } from '../../../ebt_constants';

const componentStyles = {
  toggle: ({ euiTheme }: UseEuiTheme) =>
    css({
      display: 'flex',
      width: '100%',
      alignItems: 'center',
      gap: euiTheme.size.s,
      textAlign: 'start',
      color: euiTheme.colors.textParagraph,
      '&:focus-visible': {
        outline: `${euiTheme.focus.width} solid ${euiTheme.focus.color}`,
        outlineOffset: -2,
      },
    }),
  endpoints: ({ euiTheme }: UseEuiTheme) =>
    css({
      display: 'flex',
      flex: 1,
      flexWrap: 'wrap',
      columnGap: euiTheme.size.xs,
      lineHeight: `calc(${euiTheme.size.base} + ${euiTheme.size.xs})`,
      minWidth: 0,
    }),
  destination: ({ euiTheme }: UseEuiTheme) =>
    css({ display: 'flex', minWidth: 0, gap: euiTheme.size.xs, whiteSpace: 'nowrap' }),
  page: ({ euiTheme }: UseEuiTheme) =>
    css({
      fontFamily: euiTheme.font.familyCode,
      fontSize: euiTheme.size.m,
      overflowWrap: 'anywhere',
    }),
  exit: ({ euiTheme }: UseEuiTheme) =>
    css({ fontWeight: euiTheme.font.weight.bold, color: euiTheme.colors.textHeading }),
  count: ({ euiTheme }: UseEuiTheme) =>
    css({
      display: 'inline-flex',
      alignItems: 'center',
      gap: euiTheme.size.xs,
      color: euiTheme.colors.textPrimary,
      fontSize: euiTheme.size.m,
      whiteSpace: 'nowrap',
    }),
  details: ({ euiTheme }: UseEuiTheme) =>
    css({
      width: '100%',
      padding: euiTheme.size.s,
      fontSize: euiTheme.size.m,
      whiteSpace: 'normal',
    }),
  list: ({ euiTheme }: UseEuiTheme) =>
    css({
      listStyleType: 'decimal',
      paddingInlineStart: euiTheme.size.l,
      '& > li': { marginBlockStart: euiTheme.size.xs },
    }),
  visit: ({ euiTheme }: UseEuiTheme) =>
    css({
      display: 'grid',
      gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)',
      gap: euiTheme.size.s,
    }),
  issues: ({ euiTheme }: UseEuiTheme) =>
    css({ display: 'flex', flexWrap: 'wrap', gap: euiTheme.size.s }),
};

const issueTypes = {
  jsError: {
    label: i18n.translate('xpack.digitalExperience.sessions.journey.jsErrorIssue', {
      defaultMessage: 'JS error',
    }),
    icon: 'bug',
    color: 'danger',
  },
  failedRequest: {
    label: i18n.translate('xpack.digitalExperience.sessions.journey.failedRequestIssue', {
      defaultMessage: 'Failed request',
    }),
    icon: 'warning',
    color: 'warning',
  },
  frustration: {
    label: i18n.translate('xpack.digitalExperience.sessions.journey.frustrationIssue', {
      defaultMessage: 'Frustration',
    }),
    icon: 'faceSad',
    color: 'danger',
  },
} as const;

export interface JourneyStep {
  page: string;
  issues: Array<keyof typeof issueTypes>;
}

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
  // First visits alone miss exits that return to a previous page or fall beyond the cap.
  if (exitPage && pages[pages.length - 1] !== exitPage) {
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

const pageCountLabel = (count: number) =>
  count >= SESSIONS_JOURNEY_SIZE
    ? i18n.translate('xpack.digitalExperience.sessions.journey.cappedPageCount', {
        defaultMessage: '{count}+ pages',
        values: { count },
      })
    : i18n.translate('xpack.digitalExperience.sessions.journey.pageCount', {
        defaultMessage: '{count, plural, one {# page} other {# pages}}',
        values: { count },
      });

export function JourneyTrail({
  steps,
  expanded,
  onToggle,
}: {
  steps: JourneyStep[];
  expanded: boolean;
  onToggle: () => void;
}) {
  const styles = useMemoCss(componentStyles);
  if (steps.length === 0) {
    return <EmptyCellValue />;
  }

  const entry = steps[0].page;
  const exit = steps[steps.length - 1].page;
  const count = new Set(steps.map(({ page }) => page)).size;
  return (
    <button
      type="button"
      css={styles.toggle}
      aria-expanded={expanded}
      data-test-subj="digitalExperienceSessionJourney"
      {...getEbtProps({
        action: DIGITAL_EXPERIENCE_EBT_ACTIONS.TOGGLE_SESSION_JOURNEY,
        element: SESSIONS_EBT_ELEMENTS.JOURNEY_TOGGLE,
      })}
      onClick={onToggle}
    >
      <span css={styles.endpoints}>
        {steps.length > 1 && (
          <span css={styles.page} className="eui-textTruncate" title={entry}>
            {entry}
          </span>
        )}
        <span css={styles.destination}>
          {steps.length > 1 && <EuiTextColor color="subdued">{' → '}</EuiTextColor>}
          <span css={[styles.page, styles.exit]} className="eui-textTruncate" title={exit}>
            {exit}
          </span>
        </span>
      </span>
      <span
        css={styles.count}
        title={i18n.translate('xpack.digitalExperience.sessions.journey.distinctPaths', {
          defaultMessage: 'Distinct page paths recorded in this journey',
        })}
      >
        <span>{pageCountLabel(count)}</span>
        <EuiIcon type={expanded ? 'chevronSingleUp' : 'chevronSingleDown'} aria-hidden />
      </span>
    </button>
  );
}

const endpointLabel = (index: number, length: number) => {
  if (length === 1) {
    return i18n.translate('xpack.digitalExperience.sessions.journey.entryAndExit', {
      defaultMessage: 'Entry and exit',
    });
  }
  if (index === 0) {
    return i18n.translate('xpack.digitalExperience.sessions.journey.entry', {
      defaultMessage: 'Entry',
    });
  }
  if (index === length - 1) {
    return i18n.translate('xpack.digitalExperience.sessions.journey.exit', {
      defaultMessage: 'Exit',
    });
  }
};

export function JourneyDetails({ steps }: { steps: JourneyStep[] }) {
  const styles = useMemoCss(componentStyles);
  const labelId = useId();
  return (
    <div css={styles.details}>
      <EuiTextColor id={labelId} color="subdued">
        {i18n.translate('xpack.digitalExperience.sessions.journey.firstVisits', {
          defaultMessage: 'First visits and exit page',
        })}
      </EuiTextColor>
      <ol css={styles.list} aria-labelledby={labelId}>
        {steps.map(({ page, issues }, index) => (
          <li key={index}>
            <div css={styles.visit}>
              <div>
                <span
                  css={styles.page}
                  data-test-subj="digitalExperienceSessionJourneyStep"
                  data-marked={issues.length ? 'true' : undefined}
                >
                  {page}
                </span>{' '}
                <EuiTextColor color="subdued">{endpointLabel(index, steps.length)}</EuiTextColor>
              </div>
              {issues.length > 0 && (
                <div css={styles.issues}>
                  {issues.map((issue) => {
                    const { icon, label, color } = issueTypes[issue];
                    return (
                      <EuiTextColor color={color} key={issue}>
                        <EuiIcon type={icon} size="s" aria-hidden /> {label}
                      </EuiTextColor>
                    );
                  })}
                </div>
              )}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
