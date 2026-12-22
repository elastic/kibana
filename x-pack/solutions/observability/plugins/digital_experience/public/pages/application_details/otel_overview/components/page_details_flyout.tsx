/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiLink,
  EuiPagination,
  EuiSkeletonText,
  EuiSpacer,
  EuiStat,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { APPLICATION_SOURCE } from '../../../../../common/application_source';
import type { OverviewSearchParams } from '../../../../../common/overview_filters';
import {
  PAGE_MIN_ENTRY_SESSIONS,
  assessCoreWebVitals,
} from '../../../../../common/page_assessment';
import { summaryPageOf } from '../../../../../common/sessions';
import type { PageSessionsGap } from '../../../../../common/types/overview';
import type { TopPage } from '../../../../../common/types/usage';
import { CoreWebVitalsBadge } from '../../../../components/core_web_vitals_badge';
import { LoadErrorPrompt } from '../../../../components/load_error_prompt';
import {
  APPLICATION_OVERVIEW_EBT_ELEMENTS,
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
} from '../../../../ebt_constants';
import { useApplicationData } from '../../../../hooks/use_application_data';
import { useApplicationLinks } from '../../../../hooks/use_application_links';
import { useFormatters } from '../../../../hooks/use_formatters';
import {
  PAGE_LOADS_LABEL,
  ROUTE_CHANGES_LABEL,
  SESSIONS_LABEL,
  loadTimeLabel,
} from '../../../../labels';
import { formatDurationMs } from '../../../../utils/format_duration';
import { entryPageFilterRt } from '../../../../utils/sessions_list_query';
import { pageDetailsRequestOf } from '../utils/page_details_request';
import { CompactWebVitals } from './compact_web_vitals';
import { outcomeRateOf, rateReasonOf, roundedShare } from './page_outcomes';
import { PageSegments, type PageSegmentSelection } from './page_segments';

const FETCH_ERROR_TITLE = i18n.translate(
  'xpack.digitalExperience.overview.pageDetails.fetchErrorTitle',
  { defaultMessage: 'Could not load the details of the page' }
);

const JS_ERRORS_LABEL = i18n.translate('xpack.digitalExperience.overview.pageDetails.jsErrors', {
  defaultMessage: 'JS errors',
});

const startedLabel = (started: number) =>
  i18n.translate('xpack.digitalExperience.overview.pageDetails.started', {
    defaultMessage: '{started, plural, one {# session} other {# sessions}} that started here',
    values: { started },
  });

const BOUNCE_RATE_LABEL = i18n.translate(
  'xpack.digitalExperience.overview.pageDetails.bounceRate',
  { defaultMessage: 'Bounce rate' }
);

const FAILED_REQUESTS_LABEL = i18n.translate(
  'xpack.digitalExperience.overview.pageDetails.failedRequests',
  { defaultMessage: 'Failed requests' }
);

const EXITS_LABEL = i18n.translate('xpack.digitalExperience.overview.pageDetails.exits', {
  defaultMessage: 'Exits',
});

const failedRequestSessionsLabel = (failedRequests: number) =>
  i18n.translate('xpack.digitalExperience.overview.pageDetails.failedRequestSessions', {
    defaultMessage:
      '{failedRequests, plural, one {# session} other {# sessions}} with a failed request',
    values: { failedRequests },
  });

const exitRateLabel = (rate: string) =>
  i18n.translate('xpack.digitalExperience.overview.pageDetails.exitRate', {
    defaultMessage: '{rate} of the sessions that viewed it',
    values: { rate },
  });

const exitSessionsLinkLabel = (exits: number) =>
  i18n.translate('xpack.digitalExperience.overview.pageDetails.exitSessions', {
    defaultMessage: 'Open the {exits, plural, one {# session} other {# sessions}} that ended here',
    values: { exits },
  });

const NOT_AVAILABLE = i18n.translate('xpack.digitalExperience.overview.pageDetails.notAvailable', {
  defaultMessage: 'Not available',
});

const FILTER_LABEL = i18n.translate('xpack.digitalExperience.overview.pageDetails.filter', {
  defaultMessage: 'Filter the Overview by this page',
});

const viewedSessionsLabel = (viewed: number) =>
  i18n.translate('xpack.digitalExperience.overview.pageDetails.viewedSessions', {
    defaultMessage:
      'Open the {viewed, plural, one {# session} other {# sessions}} that viewed this page',
    values: { viewed },
  });

const errorsLinkLabel = (errors: number) =>
  i18n.translate('xpack.digitalExperience.overview.pageDetails.errors', {
    defaultMessage: 'Open the {errors, plural, one {# JS error} other {# JS errors}} on this page',
    values: { errors },
  });

const NAVIGATION_LABEL = i18n.translate('xpack.digitalExperience.overview.pageDetails.navigation', {
  defaultMessage: 'Pages of Top pages, in the order of the table',
});

const CLOSE_LABEL = i18n.translate('xpack.digitalExperience.overview.pageDetails.close', {
  defaultMessage: 'Close',
});

const SESSIONS_GAPS: Record<PageSessionsGap, string> = {
  noSummaries: i18n.translate('xpack.digitalExperience.overview.pageDetails.gap.noSummaries', {
    defaultMessage:
      'The sessions of the page come from the session summaries, which are off or do not cover this time range.',
  }),
  unsupportedFilter: i18n.translate(
    'xpack.digitalExperience.overview.pageDetails.gap.unsupportedFilter',
    {
      defaultMessage:
        'The sessions of the page come from the session summaries, which the query of the Overview cannot narrow: it reads single events.',
    }
  ),
  summariesWithoutRoutes: i18n.translate(
    'xpack.digitalExperience.overview.pageDetails.gap.summariesWithoutRoutes',
    {
      defaultMessage:
        'The session summaries of this time range were written before they named pages by route. The sessions show once they are rebuilt.',
    }
  ),
};

/**
 * One page of Top pages at a glance: whether it passes the Core Web Vitals, its views and sessions,
 * the share of its measurements in each rating, for whom they are poor, and where to go next: its
 * sessions and errors from their counts, and the Overview filtered by the page or a segment of it.
 */
export function PageDetailsFlyout({
  serviceName,
  page,
  searchParams,
  navigation,
  onFilter,
  onClose,
}: {
  serviceName: string;
  page: TopPage;
  /** Where the page is among those of the table, to step to the one before or after it. */
  navigation?: { index: number; count: number; onNavigate: (index: number) => void };
  /** The Overview's filters and query, which the details are read in. */
  searchParams: OverviewSearchParams;
  /** Filters the Overview by the page, and by a segment of it when one is given. */
  onFilter: (segment?: PageSegmentSelection) => void;
  onClose: () => void;
}) {
  const titleId = useGeneratedHtmlId({ prefix: 'pageDetails' });
  const { formatNumber, formatPercent } = useFormatters();
  const { sessionsHref, pageErrorsHref } = useApplicationLinks(
    serviceName,
    APPLICATION_SOURCE.otel
  );
  const request = useMemo(
    () => pageDetailsRequestOf(searchParams, page.url),
    [searchParams, page.url]
  );
  const { response, isLoading, error, refresh } = useApplicationData(serviceName, request);
  // The sessions name a page by its route, or by the path of a URL without one
  const sessionsPage = summaryPageOf(page.url);
  // A page the Sessions filter would reject (too long) has no sessions to open
  const sessionsFilter = entryPageFilterRt.is(sessionsPage) ? sessionsPage : undefined;
  const sessions = response?.sessions ?? null;
  const bounceRate =
    sessions && sessions.started >= PAGE_MIN_ENTRY_SESSIONS
      ? sessions.bounced / sessions.started
      : null;
  // The sessions that viewed the page are what the share of failed requests and exits are of
  const failedRequestRate = sessions
    ? outcomeRateOf(sessions.failedRequests, sessions.viewed)
    : null;
  const exitRate = sessions ? outcomeRateOf(sessions.exits, sessions.viewed) : null;

  return (
    <EuiFlyout
      onClose={onClose}
      size="m"
      ownFocus
      aria-labelledby={titleId}
      data-test-subj="digitalExperienceOverviewPageDetails"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="s">
          <h2 id={titleId}>
            <code>{page.url}</code>
          </h2>
        </EuiTitle>
        <EuiSpacer size="s" />
        <EuiFlexGroup
          justifyContent="spaceBetween"
          alignItems="center"
          gutterSize="s"
          responsive={false}
        >
          <EuiFlexItem grow={false}>
            <CoreWebVitalsBadge
              assessment={assessCoreWebVitals(page)}
              data-test-subj="digitalExperienceOverviewPageDetailsAssessment"
            />
          </EuiFlexItem>
          {navigation && navigation.count > 1 && (
            <EuiFlexItem grow={false}>
              <EuiPagination
                compressed
                aria-label={NAVIGATION_LABEL}
                pageCount={navigation.count}
                activePage={navigation.index}
                onPageClick={navigation.onNavigate}
                data-test-subj="digitalExperienceOverviewPageDetailsNavigation"
              />
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
        <EuiSpacer size="m" />
        <EuiFlexGroup gutterSize="l" responsive={false} wrap>
          <EuiFlexItem grow={false}>
            <EuiStat
              titleSize="xs"
              description={PAGE_LOADS_LABEL}
              title={formatNumber(page.pageLoads)}
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiStat
              titleSize="xs"
              description={ROUTE_CHANGES_LABEL}
              title={page.routeChanges === null ? NOT_AVAILABLE : formatNumber(page.routeChanges)}
              data-test-subj="digitalExperienceOverviewPageDetailsRouteChanges"
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiStat
              titleSize="xs"
              description={loadTimeLabel(75)}
              title={
                page.loadTimeP75Ms === null ? NOT_AVAILABLE : formatDurationMs(page.loadTimeP75Ms)
              }
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiStat
              titleSize="xs"
              description={JS_ERRORS_LABEL}
              title={
                page.jsErrors === null ? (
                  NOT_AVAILABLE
                ) : page.jsErrors > 0 ? (
                  <EuiLink
                    href={pageErrorsHref(page.url)}
                    aria-label={errorsLinkLabel(page.jsErrors)}
                    data-test-subj="digitalExperienceOverviewPageDetailsErrors"
                    {...getEbtProps({
                      action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_ERRORS,
                      element: APPLICATION_OVERVIEW_EBT_ELEMENTS.PAGE_DETAILS_ERRORS,
                    })}
                  >
                    {formatNumber(page.jsErrors)}
                  </EuiLink>
                ) : (
                  formatNumber(page.jsErrors)
                )
              }
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiStat
              titleSize="xs"
              description={SESSIONS_LABEL}
              isLoading={isLoading}
              title={
                !sessions ? (
                  NOT_AVAILABLE
                ) : sessionsFilter && sessions.viewed > 0 ? (
                  <EuiLink
                    href={sessionsHref({ visitedPage: sessionsFilter })}
                    aria-label={viewedSessionsLabel(sessions.viewed)}
                    data-test-subj="digitalExperienceOverviewPageDetailsViewedSessions"
                    {...getEbtProps({
                      action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_SESSIONS,
                      element: APPLICATION_OVERVIEW_EBT_ELEMENTS.PAGE_DETAILS_VIEWED_SESSIONS,
                    })}
                  >
                    {formatNumber(sessions.viewed)}
                  </EuiLink>
                ) : (
                  formatNumber(sessions.viewed)
                )
              }
              data-test-subj="digitalExperienceOverviewPageDetailsSessions"
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiStat
              titleSize="xs"
              description={BOUNCE_RATE_LABEL}
              isLoading={isLoading}
              title={
                bounceRate === null
                  ? NOT_AVAILABLE
                  : formatPercent(Math.round(bounceRate * 1000) / 1000)
              }
              data-test-subj="digitalExperienceOverviewPageDetailsBounceRate"
            >
              {sessions && (
                <EuiText
                  size="xs"
                  color="subdued"
                  data-test-subj="digitalExperienceOverviewPageDetailsStarted"
                >
                  <FormattedMessage
                    id="xpack.digitalExperience.overview.pageDetails.startedOf"
                    defaultMessage="of {sessions}"
                    values={{
                      sessions:
                        sessionsFilter && sessions.started > 0 ? (
                          <EuiLink
                            href={sessionsHref({ entryPage: sessionsFilter })}
                            data-test-subj="digitalExperienceOverviewPageDetailsStartedSessions"
                            {...getEbtProps({
                              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_SESSIONS,
                              element:
                                APPLICATION_OVERVIEW_EBT_ELEMENTS.PAGE_DETAILS_STARTED_SESSIONS,
                            })}
                          >
                            {startedLabel(sessions.started)}
                          </EuiLink>
                        ) : (
                          startedLabel(sessions.started)
                        ),
                    }}
                  />
                </EuiText>
              )}
            </EuiStat>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiStat
              titleSize="xs"
              description={FAILED_REQUESTS_LABEL}
              isLoading={isLoading}
              title={
                failedRequestRate === null
                  ? NOT_AVAILABLE
                  : formatPercent(roundedShare(failedRequestRate))
              }
              data-test-subj="digitalExperienceOverviewPageDetailsFailedRequests"
            >
              {sessions && (
                <EuiText
                  size="xs"
                  color="subdued"
                  data-test-subj="digitalExperienceOverviewPageDetailsFailedRequestSessions"
                >
                  {failedRequestRate === null ? (
                    rateReasonOf(sessions.viewed)
                  ) : sessionsFilter && sessions.failedRequests > 0 ? (
                    <EuiLink
                      href={sessionsHref({ failedRequestPage: sessionsFilter })}
                      data-test-subj="digitalExperienceOverviewPageDetailsFailedRequestsLink"
                      {...getEbtProps({
                        action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_SESSIONS,
                        element:
                          APPLICATION_OVERVIEW_EBT_ELEMENTS.PAGE_DETAILS_FAILED_REQUEST_SESSIONS,
                      })}
                    >
                      {failedRequestSessionsLabel(sessions.failedRequests)}
                    </EuiLink>
                  ) : (
                    failedRequestSessionsLabel(sessions.failedRequests)
                  )}
                </EuiText>
              )}
            </EuiStat>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiStat
              titleSize="xs"
              description={EXITS_LABEL}
              isLoading={isLoading}
              title={
                !sessions ? (
                  NOT_AVAILABLE
                ) : sessionsFilter && sessions.exits > 0 ? (
                  <EuiLink
                    href={sessionsHref({ exitPage: sessionsFilter })}
                    aria-label={exitSessionsLinkLabel(sessions.exits)}
                    data-test-subj="digitalExperienceOverviewPageDetailsExitsLink"
                    {...getEbtProps({
                      action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_SESSIONS,
                      element: APPLICATION_OVERVIEW_EBT_ELEMENTS.PAGE_DETAILS_EXIT_SESSIONS,
                    })}
                  >
                    {formatNumber(sessions.exits)}
                  </EuiLink>
                ) : (
                  formatNumber(sessions.exits)
                )
              }
              data-test-subj="digitalExperienceOverviewPageDetailsExits"
            >
              {sessions && (
                <EuiText
                  size="xs"
                  color="subdued"
                  data-test-subj="digitalExperienceOverviewPageDetailsExitRate"
                >
                  {exitRate === null
                    ? rateReasonOf(sessions.viewed)
                    : exitRateLabel(formatPercent(roundedShare(exitRate)))}
                </EuiText>
              )}
            </EuiStat>
          </EuiFlexItem>
        </EuiFlexGroup>
        {response?.sessionsGap && (
          <>
            <EuiSpacer size="xs" />
            <EuiText
              size="xs"
              color="subdued"
              data-test-subj="digitalExperienceOverviewPageDetailsSessionsGap"
            >
              <p>{SESSIONS_GAPS[response.sessionsGap]}</p>
            </EuiText>
          </>
        )}
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        {error ? (
          <LoadErrorPrompt
            data-test-subj="digitalExperienceOverviewPageDetailsError"
            retryDataTestSubj="digitalExperienceOverviewPageDetailsRetry"
            retryEbtElement={APPLICATION_OVERVIEW_EBT_ELEMENTS.PAGE_DETAILS_RETRY}
            title={FETCH_ERROR_TITLE}
            error={error}
            onRetry={refresh}
            headingLevel="h3"
          />
        ) : isLoading || !response ? (
          <EuiSkeletonText lines={8} data-test-subj="digitalExperienceOverviewPageDetailsLoading" />
        ) : (
          <>
            <CompactWebVitals webVitals={response.webVitals} />
            <EuiSpacer size="l" />
            <PageSegments
              // Starts again on the worst vital of each page stepped to
              key={page.url}
              segments={response.segments}
              webVitals={response.webVitals}
              onSelect={(segment) => {
                onFilter(segment);
                onClose();
              }}
            />
          </>
        )}
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="spaceBetween" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              iconType="cross"
              flush="left"
              onClick={onClose}
              data-test-subj="digitalExperienceOverviewPageDetailsClose"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CLOSE_DETAILS,
                element: APPLICATION_OVERVIEW_EBT_ELEMENTS.PAGE_DETAILS_CLOSE,
              })}
            >
              {CLOSE_LABEL}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              fill
              iconType="filter"
              onClick={() => {
                onFilter();
                onClose();
              }}
              data-test-subj="digitalExperienceOverviewPageDetailsFilter"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
                element: APPLICATION_OVERVIEW_EBT_ELEMENTS.PAGE_DETAILS_FILTER,
              })}
            >
              {FILTER_LABEL}
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </EuiFlyout>
  );
}
