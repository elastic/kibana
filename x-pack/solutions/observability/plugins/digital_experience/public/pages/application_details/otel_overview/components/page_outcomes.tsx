/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiLink, EuiLoadingSpinner } from '@elastic/eui';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { PAGE_MIN_VIEWED_SESSIONS } from '../../../../../common/page_assessment';
import { summaryPageOf } from '../../../../../common/sessions';
import type { TopPage } from '../../../../../common/types/usage';
import {
  APPLICATION_OVERVIEW_EBT_ELEMENTS,
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
} from '../../../../ebt_constants';
import type { useFormatters } from '../../../../hooks/use_formatters';
import { metricColumnPreset } from '../../../../utils/column_presets';
import { entryPageFilterRt } from '../../../../utils/sessions_list_query';
import {
  NO_SUMMARIES,
  QUERY_REASON,
  WITHOUT_ROUTES_REASON,
  type PageEntries,
} from './page_entries';
import { StackedValue, UnknownValue } from './top_page_cells';

const FAILED_REQUESTS_LABEL = i18n.translate(
  'xpack.digitalExperience.overview.topPages.failedRequestsLabel',
  { defaultMessage: 'Failed requests' }
);

const FAILED_REQUESTS_TOOLTIP = i18n.translate(
  'xpack.digitalExperience.overview.topPages.failedRequestsTooltip',
  {
    defaultMessage:
      'The share of the sessions that viewed the page with at least one failed HTTP request on it, from {count} sessions. They come from the session summaries, which are built in the background, so the latest few minutes can be missing.',
    values: { count: PAGE_MIN_VIEWED_SESSIONS },
  }
);

const EXITS_LABEL = i18n.translate('xpack.digitalExperience.overview.topPages.exitsLabel', {
  defaultMessage: 'Exits',
});

const EXITS_TOOLTIP = i18n.translate('xpack.digitalExperience.overview.topPages.exitsTooltip', {
  defaultMessage:
    'Sessions that ended on the page. They come from the session summaries, which are built in the background, so the latest few minutes can be missing.',
});

const EXIT_RATE_LABEL = i18n.translate('xpack.digitalExperience.overview.topPages.exitRateLabel', {
  defaultMessage: 'Exit rate',
});

const EXIT_RATE_TOOLTIP = i18n.translate(
  'xpack.digitalExperience.overview.topPages.exitRateTooltip',
  {
    defaultMessage:
      'The share of the sessions that viewed the page that ended on it, from {count} sessions.',
    values: { count: PAGE_MIN_VIEWED_SESSIONS },
  }
);

const NO_VIEWS = i18n.translate('xpack.digitalExperience.overview.topPages.noViews', {
  defaultMessage: 'No session viewed this page.',
});

const TOO_FEW_VIEWS = i18n.translate('xpack.digitalExperience.overview.topPages.tooFewViews', {
  defaultMessage: 'Fewer than {count} sessions viewed this page, too few for a rate.',
  values: { count: PAGE_MIN_VIEWED_SESSIONS },
});

const loadErrorReason = (message: string) =>
  i18n.translate('xpack.digitalExperience.overview.topPages.outcomesError', {
    defaultMessage: 'Could not load the sessions of the pages: {message}',
    values: { message },
  });

const OUTSIDE_LIST_REASON = i18n.translate(
  'xpack.digitalExperience.overview.topPages.outcomesOutsideList',
  {
    defaultMessage:
      'Not counted: fewer sessions than on the pages with the most of them had this on this page.',
  }
);

const failedRequestsLinkLabel = (page: string, sessions: number) =>
  i18n.translate('xpack.digitalExperience.overview.topPages.failedRequestsLink', {
    defaultMessage:
      'Open the {sessions, plural, one {# session} other {# sessions}} with a failed request on {page}',
    values: { page, sessions },
  });

const exitsLinkLabel = (page: string, sessions: number) =>
  i18n.translate('xpack.digitalExperience.overview.topPages.exitsLink', {
    defaultMessage:
      'Open the {sessions, plural, one {# session} other {# sessions}} that ended on {page}',
    values: { page, sessions },
  });

/** What the details of a page count of its sessions, from which its rates are worked out. */
export interface PageOutcomeCounts {
  /** The sessions that viewed the page: what the shares are of. */
  viewed: number;
  failedRequests: number;
  exits: number;
}

/**
 * The share of the sessions that viewed a page that `sessions` of them are, from 0 to 1; `null`
 * with too few of them recorded for a rate, whatever each stands for under sampling. A few of them
 * can be counted for a page they did not view as a journey is cut to its first pages, so it never
 * passes 1.
 */
export const outcomeRateOf = (
  sessions: number,
  viewed: number,
  recordedViewed: number = viewed
): number | null =>
  recordedViewed < PAGE_MIN_VIEWED_SESSIONS || viewed === 0 ? null : Math.min(1, sessions / viewed);

/** A share to the tenth of a percent, as the bounce rate is shown. */
export const roundedShare = (rate: number): number => Math.round(rate * 1000) / 1000;

/** Why a page has no rate with `recordedViewed` sessions recorded that viewed it. */
export const rateReasonOf = (recordedViewed: number): string =>
  recordedViewed === 0 ? NO_VIEWS : TOO_FEW_VIEWS;

type PageOutcome =
  | { kind: 'loading' }
  | { kind: 'unknown'; reason: string }
  | {
      kind: 'known';
      page: string;
      viewed: number;
      recordedViewed: number;
      /** `null` when the page is outside the list of those with the most of them. */
      failedRequests: number | null;
      exits: number | null;
    };

/**
 * The sessions that viewed one page of Top pages, had a failed request on it or ended on it, or why
 * they are not known. A page missing from a list that is complete had none; from one that is not,
 * fewer than its last page.
 */
export const pageOutcomeOf = (
  { response, isLoading, error, hasQuery }: PageEntries,
  url: string
): PageOutcome => {
  if (hasQuery) return { kind: 'unknown', reason: QUERY_REASON };
  if (error) return { kind: 'unknown', reason: loadErrorReason(error.message) };
  if (!response) return isLoading ? { kind: 'loading' } : { kind: 'unknown', reason: NO_SUMMARIES };
  const { hasSummaries, pageSessions, pageSessionsComplete, summariesWithoutRoutes } = response;
  if (!hasSummaries) return { kind: 'unknown', reason: NO_SUMMARIES };
  // Named in the summaries by its route, or by its path without one
  const page = summaryPageOf(url);
  const sessions = pageSessions.find((candidate) => candidate.page === page);
  if (summariesWithoutRoutes && !sessions) {
    return { kind: 'unknown', reason: WITHOUT_ROUTES_REASON };
  }
  // A page is listed with none where another list has it: known to have none only if its list is
  // complete
  const countOf = (count: number | undefined, isComplete: boolean): number | null =>
    count ? count : isComplete ? 0 : null;
  const viewed = countOf(sessions?.viewed, pageSessionsComplete.viewed);
  if (viewed === null) return { kind: 'unknown', reason: OUTSIDE_LIST_REASON };
  return {
    kind: 'known',
    page,
    viewed,
    recordedViewed: sessions?.recordedViewed ?? 0,
    failedRequests: countOf(sessions?.failedRequests, pageSessionsComplete.failedRequests),
    exits: countOf(sessions?.exits, pageSessionsComplete.exits),
  };
};

/**
 * The Failed requests, Exits and Exit rate columns of Top pages, from the session summaries: the
 * share of the sessions that viewed a page with a failed request on it, the sessions that ended on
 * it and their share of those that viewed it. The shares and counts open the sessions on the
 * Sessions tab. Compact, the exits and their rate share one column, the rate under the exits.
 */
export const pageOutcomeColumns = (
  entries: PageEntries,
  { formatNumber, formatPercent }: ReturnType<typeof useFormatters>,
  { isCompact = false }: { isCompact?: boolean } = {}
): Array<EuiBasicTableColumn<TopPage>> => {
  const outcomeOf = (page: TopPage) => pageOutcomeOf(entries, page.url);
  const share = (rate: number) => formatPercent(roundedShare(rate));
  const placeholder = (outcome: Exclude<PageOutcome, { kind: 'known' }>) =>
    outcome.kind === 'loading' ? (
      <EuiLoadingSpinner size="s" data-test-subj="digitalExperienceTopPageOutcomesLoading" />
    ) : (
      <UnknownValue reason={outcome.reason} />
    );

  const failedRequestsOf = (page: TopPage) => {
    const outcome = outcomeOf(page);
    if (outcome.kind !== 'known') return placeholder(outcome);
    const { failedRequests, viewed, recordedViewed } = outcome;
    if (failedRequests === null) return <UnknownValue reason={OUTSIDE_LIST_REASON} />;
    const rate = outcomeRateOf(failedRequests, viewed, recordedViewed);
    if (rate === null) return <UnknownValue reason={rateReasonOf(recordedViewed)} />;
    // A page the list's filter would reject (too long) has no sessions to open
    if (failedRequests === 0 || !entryPageFilterRt.is(outcome.page)) {
      return <span data-test-subj="digitalExperienceTopPageFailedRequests">{share(rate)}</span>;
    }
    return (
      <EuiLink
        href={entries.sessionsHref({ failedRequestPage: outcome.page })}
        aria-label={failedRequestsLinkLabel(outcome.page, failedRequests)}
        data-test-subj="digitalExperienceTopPageFailedRequests"
        {...getEbtProps({
          action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_SESSIONS,
          element: APPLICATION_OVERVIEW_EBT_ELEMENTS.FAILED_REQUEST_PAGE_SESSIONS_LINK,
        })}
      >
        {share(rate)}
      </EuiLink>
    );
  };
  const exitsOf = (page: TopPage) => {
    const outcome = outcomeOf(page);
    if (outcome.kind !== 'known') return placeholder(outcome);
    if (outcome.exits === null) return <UnknownValue reason={OUTSIDE_LIST_REASON} />;
    if (outcome.exits === 0 || !entryPageFilterRt.is(outcome.page)) {
      return formatNumber(outcome.exits);
    }
    return (
      <EuiLink
        href={entries.sessionsHref({ exitPage: outcome.page })}
        aria-label={exitsLinkLabel(outcome.page, outcome.exits)}
        data-test-subj="digitalExperienceTopPageExits"
        {...getEbtProps({
          action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_SESSIONS,
          element: APPLICATION_OVERVIEW_EBT_ELEMENTS.EXIT_PAGE_SESSIONS_LINK,
        })}
      >
        {formatNumber(outcome.exits)}
      </EuiLink>
    );
  };
  const exitRateOf = (page: TopPage) => {
    const outcome = outcomeOf(page);
    if (outcome.kind !== 'known') return placeholder(outcome);
    if (outcome.exits === null) return <UnknownValue reason={OUTSIDE_LIST_REASON} />;
    const rate = outcomeRateOf(outcome.exits, outcome.viewed, outcome.recordedViewed);
    if (rate === null) return <UnknownValue reason={rateReasonOf(outcome.recordedViewed)} />;
    return <span data-test-subj="digitalExperienceTopPageExitRate">{share(rate)}</span>;
  };
  /** Pages with nothing known sort last. */
  const sortBy = (read: (outcome: Extract<PageOutcome, { kind: 'known' }>) => number | null) => {
    return (page: TopPage) => {
      const outcome = outcomeOf(page);
      return outcome.kind === 'known' ? (read(outcome) ?? -1) : -1;
    };
  };
  const failedRequestsSort = sortBy(({ failedRequests, viewed, recordedViewed }) =>
    failedRequests === null ? null : outcomeRateOf(failedRequests, viewed, recordedViewed)
  );
  const exitsSort = sortBy(({ exits }) => exits);
  const exitRateSort = sortBy(({ exits, viewed, recordedViewed }) =>
    exits === null ? null : outcomeRateOf(exits, viewed, recordedViewed)
  );

  // The fields name the columns the table is sorted by: a page has no such fields
  const failedRequestsColumn: EuiBasicTableColumn<TopPage> = {
    field: 'failedRequests',
    name: FAILED_REQUESTS_LABEL,
    nameTooltip: { content: FAILED_REQUESTS_TOOLTIP },
    ...metricColumnPreset<TopPage>(),
    sortable: failedRequestsSort,
    render: (_: unknown, page: TopPage) => failedRequestsOf(page),
  };
  if (isCompact) {
    return [
      failedRequestsColumn,
      {
        field: 'exits',
        name: <StackedValue primary={EXITS_LABEL} secondary={EXIT_RATE_LABEL} />,
        nameTooltip: { content: `${EXITS_TOOLTIP} ${EXIT_RATE_TOOLTIP}` },
        ...metricColumnPreset<TopPage>(),
        sortable: exitsSort,
        render: (_: unknown, page: TopPage) => (
          <StackedValue primary={exitsOf(page)} secondary={exitRateOf(page)} />
        ),
      },
    ];
  }
  return [
    failedRequestsColumn,
    {
      field: 'exits',
      name: EXITS_LABEL,
      nameTooltip: { content: EXITS_TOOLTIP },
      ...metricColumnPreset<TopPage>(),
      sortable: exitsSort,
      render: (_: unknown, page: TopPage) => exitsOf(page),
    },
    {
      field: 'exitRate',
      name: EXIT_RATE_LABEL,
      nameTooltip: { content: EXIT_RATE_TOOLTIP },
      ...metricColumnPreset<TopPage>(),
      sortable: exitRateSort,
      render: (_: unknown, page: TopPage) => exitRateOf(page),
    },
  ];
};
