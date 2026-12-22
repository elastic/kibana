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
import { PAGE_MIN_ENTRY_SESSIONS } from '../../../../../common/page_assessment';
import { summaryPageOf } from '../../../../../common/sessions';
import type { ApplicationEntryPagesResponse } from '../../../../../common/types/overview';
import type { TopPage } from '../../../../../common/types/usage';
import {
  APPLICATION_OVERVIEW_EBT_ELEMENTS,
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
} from '../../../../ebt_constants';
import type { useFormatters } from '../../../../hooks/use_formatters';
import { metricColumnPreset } from '../../../../utils/column_presets';
import {
  entryPageFilterRt,
  type SessionsListUrlQuery,
} from '../../../../utils/sessions_list_query';
import { StackedValue, UnknownValue } from './top_page_cells';

const ENTRIES_LABEL = i18n.translate('xpack.digitalExperience.overview.topPages.entriesLabel', {
  defaultMessage: 'Entries',
});

const ENTRIES_TOOLTIP = i18n.translate('xpack.digitalExperience.overview.topPages.entriesTooltip', {
  defaultMessage:
    'Sessions that started on the page. They come from the session summaries, which are built in the background, so the latest few minutes can be missing.',
});

export const DRILLDOWN_NOTE = i18n.translate(
  'xpack.digitalExperience.overview.topPages.drilldownNote',
  {
    defaultMessage:
      'The Sessions tab has no filter for the device, so a page opens sessions across all devices.',
  }
);

const BOUNCE_RATE_LABEL = i18n.translate(
  'xpack.digitalExperience.overview.topPages.bounceRateLabel',
  { defaultMessage: 'Bounce rate' }
);

const BOUNCE_RATE_TOOLTIP = i18n.translate(
  'xpack.digitalExperience.overview.topPages.bounceRateTooltip',
  {
    defaultMessage:
      'The share of the sessions that started on the page and left without visiting another page, from {count} sessions.',
    values: { count: PAGE_MIN_ENTRY_SESSIONS },
  }
);

export const NO_SUMMARIES = i18n.translate(
  'xpack.digitalExperience.overview.topPages.noSummaries',
  {
    defaultMessage:
      'No session summaries in this time range. They are built in the background, and none exist until sessions are set up on the Sessions tab.',
  }
);

export const QUERY_REASON = i18n.translate(
  'xpack.digitalExperience.overview.topPages.entriesQuery',
  {
    defaultMessage:
      'Not known with a query: it reads single events, which the session summaries do not keep.',
  }
);

const NO_ENTRIES = i18n.translate('xpack.digitalExperience.overview.topPages.noEntries', {
  defaultMessage: 'No session started on this page.',
});

const TOO_FEW_ENTRIES = i18n.translate('xpack.digitalExperience.overview.topPages.tooFewEntries', {
  defaultMessage: 'Fewer than {count} sessions started on this page, too few for a rate.',
  values: { count: PAGE_MIN_ENTRY_SESSIONS },
});

const loadErrorReason = (message: string) =>
  i18n.translate('xpack.digitalExperience.overview.topPages.entriesError', {
    defaultMessage: 'Could not load the sessions that started on the pages: {message}',
    values: { message },
  });

export const WITHOUT_ROUTES_REASON = i18n.translate(
  'xpack.digitalExperience.overview.topPages.entriesWithoutRoutes',
  {
    defaultMessage:
      'The session summaries of this time range were written before they named pages by route. The sessions show once they are rebuilt.',
  }
);

const outsideListReason = (count: number) =>
  i18n.translate('xpack.digitalExperience.overview.topPages.entriesOutsideList', {
    defaultMessage:
      'Fewer sessions started on this page than on the {count} pages they started on the most, which are the ones counted.',
    values: { count },
  });

const sessionsLinkLabel = (page: string) =>
  i18n.translate('xpack.digitalExperience.overview.topPages.entriesLink', {
    defaultMessage: 'Open the sessions that started on {page}',
    values: { page },
  });

/** The sessions that started on the pages, read apart from Top pages, from the session summaries. */
export interface PageEntries {
  response: ApplicationEntryPagesResponse | undefined;
  isLoading: boolean;
  error: Error | undefined;
  /** A KQL query is set, which reads single events: the session summaries cannot be narrowed by it. */
  hasQuery: boolean;
  /** A filter is set that the Sessions tab can't take, so a page opens more sessions than it lists. */
  isDrilldownBroader: boolean;
  sessionsHref: (query: SessionsListUrlQuery) => string;
}

type PageEntry =
  | { kind: 'loading' }
  | { kind: 'unknown'; reason: string }
  | { kind: 'known'; page: string; sessions: number; bounceRate: number | null };

/** The sessions that started on one page of Top pages, or why they are not known. */
export const pageEntryOf = (
  { response, isLoading, error, hasQuery }: PageEntries,
  url: string
): PageEntry => {
  if (hasQuery) return { kind: 'unknown', reason: QUERY_REASON };
  if (error) return { kind: 'unknown', reason: loadErrorReason(error.message) };
  if (!response) return isLoading ? { kind: 'loading' } : { kind: 'unknown', reason: NO_SUMMARIES };
  const { hasSummaries, entryPages, isComplete, summariesWithoutRoutes } = response;
  if (!hasSummaries) return { kind: 'unknown', reason: NO_SUMMARIES };
  // Named in the summaries by its route, or by its path without one
  const page = summaryPageOf(url);
  const entry = entryPages.find((candidate) => candidate.page === page);
  if (!entry) {
    if (summariesWithoutRoutes) return { kind: 'unknown', reason: WITHOUT_ROUTES_REASON };
    return isComplete
      ? { kind: 'known', page, sessions: 0, bounceRate: null }
      : { kind: 'unknown', reason: outsideListReason(entryPages.length) };
  }
  return {
    kind: 'known',
    page,
    sessions: entry.sessions,
    bounceRate: entry.sessions >= PAGE_MIN_ENTRY_SESSIONS ? entry.bounceRate : null,
  };
};

/**
 * The Entries and Bounce rate columns of Top pages: the sessions that started on each page, which
 * open on the Sessions tab, and the share of them that left without another page. Compact, they
 * share one column, the bounce rate under the entries.
 */
export const pageEntryColumns = (
  entries: PageEntries,
  { formatNumber, formatPercent }: ReturnType<typeof useFormatters>,
  { isCompact = false }: { isCompact?: boolean } = {}
): Array<EuiBasicTableColumn<TopPage>> => {
  const entryOf = (page: TopPage) => pageEntryOf(entries, page.url);
  const placeholder = (entry: PageEntry) =>
    entry.kind === 'loading' ? (
      <EuiLoadingSpinner size="s" data-test-subj="digitalExperienceTopPageEntriesLoading" />
    ) : entry.kind === 'unknown' ? (
      <UnknownValue reason={entry.reason} />
    ) : null;
  const entriesOf = (page: TopPage) => {
    const entry = entryOf(page);
    if (entry.kind !== 'known') return placeholder(entry);
    // A page the list's filter would reject (too long) has no sessions to open
    if (entry.sessions === 0 || !entryPageFilterRt.is(entry.page)) {
      return formatNumber(entry.sessions);
    }
    return (
      <EuiLink
        href={entries.sessionsHref({ entryPage: entry.page })}
        aria-label={sessionsLinkLabel(entry.page)}
        data-test-subj="digitalExperienceTopPageEntries"
        {...getEbtProps({
          action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_SESSIONS,
          element: APPLICATION_OVERVIEW_EBT_ELEMENTS.ENTRY_PAGE_SESSIONS_LINK,
        })}
      >
        {formatNumber(entry.sessions)}
      </EuiLink>
    );
  };
  const bounceRateOf = (page: TopPage) => {
    const entry = entryOf(page);
    if (entry.kind !== 'known') return placeholder(entry);
    if (entry.bounceRate === null) {
      return <UnknownValue reason={entry.sessions === 0 ? NO_ENTRIES : TOO_FEW_ENTRIES} />;
    }
    return (
      <span data-test-subj="digitalExperienceTopPageBounceRate">
        {formatPercent(Math.round(entry.bounceRate * 1000) / 1000)}
      </span>
    );
  };
  const entriesSort = (page: TopPage) => {
    const entry = entryOf(page);
    return entry.kind === 'known' ? entry.sessions : -1;
  };
  const entriesTooltip = entries.isDrilldownBroader
    ? `${ENTRIES_TOOLTIP} ${DRILLDOWN_NOTE}`
    : ENTRIES_TOOLTIP;
  // The fields name the columns the table is sorted by: a page has no such fields
  if (isCompact) {
    return [
      {
        field: 'entries',
        name: <StackedValue primary={ENTRIES_LABEL} secondary={BOUNCE_RATE_LABEL} />,
        nameTooltip: { content: `${entriesTooltip} ${BOUNCE_RATE_TOOLTIP}` },
        ...metricColumnPreset<TopPage>(),
        sortable: entriesSort,
        render: (_: unknown, page: TopPage) => (
          <StackedValue primary={entriesOf(page)} secondary={bounceRateOf(page)} />
        ),
      },
    ];
  }
  return [
    {
      field: 'entries',
      name: ENTRIES_LABEL,
      nameTooltip: { content: entriesTooltip },
      ...metricColumnPreset<TopPage>(),
      sortable: entriesSort,
      render: (_: unknown, page: TopPage) => entriesOf(page),
    },
    {
      field: 'bounceRate',
      name: BOUNCE_RATE_LABEL,
      nameTooltip: { content: BOUNCE_RATE_TOOLTIP },
      ...metricColumnPreset<TopPage>(),
      sortable: (page: TopPage) => {
        const entry = entryOf(page);
        return entry.kind === 'known' ? (entry.bounceRate ?? -1) : -1;
      },
      render: (_: unknown, page: TopPage) => bounceRateOf(page),
    },
  ];
};
