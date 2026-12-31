/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useRef, useState } from 'react';
import {
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlexGrid,
  EuiIcon,
  EuiIconTip,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSelect,
  EuiSpacer,
  EuiStat,
  EuiSwitch,
  EuiTabs,
  EuiTab,
  EuiText,
} from '@elastic/eui';
import { AppHeader } from '@kbn/app-header';
import type { DocLinksStart, HttpStart } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import type { QueryLogsDiscoverLocator } from './discover';
import { PLUGIN_NAME, SLOW_QUERY_MS } from '../../common/constants';
import type {
  QueryListOptions,
  QueryLogSource,
  QueryLogsSummary,
  SummaryRequest,
} from '../../common/types';
import type { QueryLogsDeployment } from '../deployment';
import { formatDuration, getIntlTimeZone } from './formatters';
import { useCloudMenu } from './use_cloud_menu';
import { useQueryLogsSummary } from './use_query_logs_summary';
import { PerformanceChart } from './performance_chart';
import { Sources, sourcesTitle } from './sources';
import { problemCategories, RecentQueries, recentQueriesTitle } from './recent_queries';

const ranges = [
  {
    value: '1h',
    text: i18n.translate('xpack.queryLogs.overview.hour', { defaultMessage: 'Last hour' }),
  },
  {
    value: '24h',
    text: i18n.translate('xpack.queryLogs.overview.day', { defaultMessage: 'Last 24 hours' }),
  },
  {
    value: '7d',
    text: i18n.translate('xpack.queryLogs.overview.week', { defaultMessage: 'Last 7 days' }),
  },
] as const;

type Drilldown = NonNullable<QueryListOptions['problem']> | 'slow';

const SummaryCards = ({
  summary,
  onSelect,
}: {
  summary: QueryLogsSummary;
  onSelect: (filter: Drilldown) => void;
}) => {
  const countFormatter = new Intl.NumberFormat(i18n.getLocale());
  const countLink = (count: number, label: string, filter: Drilldown, showLabel = false) => {
    const text = showLabel
      ? i18n.translate('xpack.queryLogs.overview.categoryDetail', {
          defaultMessage: '{label}: {count, number}',
          values: { label, count },
        })
      : countFormatter.format(count);
    return count > 0 ? (
      <EuiButtonEmpty
        flush="both"
        size={showLabel ? 'xs' : 's'}
        css={{ font: 'inherit' }}
        onClick={() => onSelect(filter)}
        aria-label={i18n.translate('xpack.queryLogs.overview.viewQueriesAriaLabel', {
          defaultMessage: 'View queries for {label}: {count, number}',
          values: { label, count },
        })}
      >
        {text}
      </EuiButtonEmpty>
    ) : (
      text
    );
  };
  const problemsLabel = i18n.translate('xpack.queryLogs.overview.problems', {
    defaultMessage: 'Problems',
  });
  const slowLabel = i18n.translate('xpack.queryLogs.overview.slow', {
    defaultMessage: 'Slow queries',
  });
  const cards = [
    {
      label: i18n.translate('xpack.queryLogs.overview.total', { defaultMessage: 'Logged queries' }),
      value: countFormatter.format(summary.total),
    },
    {
      label: i18n.translate('xpack.queryLogs.overview.latency', {
        defaultMessage: 'Median latency',
      }),
      value: formatDuration(summary.median),
      detail: i18n.translate('xpack.queryLogs.overview.p95', {
        defaultMessage: 'p95: {duration}',
        values: { duration: formatDuration(summary.p95) },
      }),
    },
    {
      label: problemsLabel,
      value: countLink(summary.problems, problemsLabel, 'any'),
      detail: (
        <EuiFlexGroup gutterSize="s" wrap responsive={false} alignItems="center">
          {problemCategories.map(({ value, text }) => (
            <EuiFlexItem key={value} grow={false}>
              {countLink(summary[value], text, value, true)}
            </EuiFlexItem>
          ))}
          <EuiFlexItem grow={false}>
            <EuiIconTip
              aria-label={problemsLabel}
              content={i18n.translate('xpack.queryLogs.overview.problemsTooltip', {
                defaultMessage:
                  'Failed includes cancellations. A query can have multiple problems but counts only once in the total.',
              })}
            />
          </EuiFlexItem>
        </EuiFlexGroup>
      ),
    },
    {
      label: slowLabel,
      value: countLink(summary.slow, slowLabel, 'slow'),
      detail: i18n.translate('xpack.queryLogs.overview.threshold', {
        defaultMessage: '{threshold, number} ms or longer',
        values: { threshold: SLOW_QUERY_MS },
      }),
    },
  ];
  return (
    <EuiFlexGrid columns={4} gutterSize="m">
      {cards.map(({ label, value, detail }) => (
        <EuiFlexItem key={label}>
          <EuiPanel hasBorder hasShadow={false}>
            <EuiStat title={value} titleSize="l" description={label} />
            {detail && (
              <EuiText size="xs" color="subdued">
                {detail}
              </EuiText>
            )}
          </EuiPanel>
        </EuiFlexItem>
      ))}
    </EuiFlexGrid>
  );
};

interface PerformanceOverviewProps {
  http: HttpStart;
  discoverLocator?: QueryLogsDiscoverLocator;
  deployment: QueryLogsDeployment;
  cloudDeploymentUrl?: string;
  docLinks: DocLinksStart;
  loggingOffClusterUuid?: string;
  timeZone: string;
}

export const PerformanceOverview = ({
  http,
  discoverLocator,
  deployment,
  cloudDeploymentUrl,
  docLinks,
  loggingOffClusterUuid,
  timeZone,
}: PerformanceOverviewProps) => {
  const menu = useCloudMenu(deployment, cloudDeploymentUrl);
  const [showSources, setShowSources] = useState(false);
  const recentPanel = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState<SummaryRequest>(() => ({ range: '24h', to: Date.now() }));
  // Kept here so table filters and sorting survive while a new scope loads.
  const [listOptions, setListOptions] = useState<QueryListOptions>({
    sortField: 'timestamp',
    sortDirection: 'desc',
  });
  const { status, summary, clusters } = useQueryLogsSummary(http, query);
  const openRecent = useCallback((options: QueryListOptions) => {
    setListOptions(options);
    setShowSources(false);
    requestAnimationFrame(() => recentPanel.current?.focus());
  }, []);
  const showQueries = (filter: Drilldown) =>
    openRecent(
      filter === 'slow'
        ? { slowOnly: true, sortField: 'duration', sortDirection: 'desc' }
        : { problem: filter, sortField: 'timestamp', sortDirection: 'desc' }
    );
  const showSourceQueries = useCallback(
    ({ apiKey, user }: QueryLogSource) => {
      const sort = { sortField: 'timestamp', sortDirection: 'desc' } as const;
      if (apiKey) {
        openRecent({ source: apiKey, sourceKind: 'apiKey', sourceOwner: user, ...sort });
      } else if (user) {
        openRecent({ source: user, sourceKind: 'user', ...sort });
      }
    },
    [openRecent]
  );
  const backgroundLabel = i18n.translate('xpack.queryLogs.overview.includeBackgroundSwitch', {
    defaultMessage: 'Include background activity',
  });

  const showLoggingOffNote =
    loggingOffClusterUuid !== undefined &&
    (query.clusterUuid === undefined || query.clusterUuid === loggingOffClusterUuid) &&
    clusters.some(({ uuid }) => uuid === loggingOffClusterUuid);

  const options = clusters.map(({ uuid, name }) => ({
    value: uuid,
    text: name ? `${name} (${uuid})` : uuid,
  }));
  if (query.clusterUuid && !clusters.some(({ uuid }) => uuid === query.clusterUuid)) {
    options.push({ value: query.clusterUuid, text: query.clusterUuid });
  }

  return (
    <>
      <AppHeader title={PLUGIN_NAME} spacing="flush" menu={menu} />
      <EuiSpacer size="m" />
      {showLoggingOffNote && (
        <>
          <KbnWarningCallout
            data-test-subj="queryLogsLoggingOffCallout"
            title={
              <FormattedMessage
                id="xpack.queryLogs.overview.loggingOff"
                defaultMessage="Query logging is off for this cluster. New queries on this cluster aren't being logged."
              />
            }
            actionProps={{
              primary: {
                children: i18n.translate('xpack.queryLogs.overview.loggingOffDocs', {
                  defaultMessage: 'Read the guide',
                }),
                href: docLinks.links.management.queryLogs,
                target: '_blank',
              },
            }}
          />
          <EuiSpacer size="m" />
        </>
      )}
      <EuiFlexGroup alignItems="center" gutterSize="s" wrap>
        <EuiFlexItem>
          <EuiText size="s" color="subdued">
            <FormattedMessage
              id="xpack.queryLogs.overview.scope"
              defaultMessage="Only available query logs are shown. Logging settings, retention and shipping delays can affect these numbers."
            />
          </EuiText>
        </EuiFlexItem>
        {summary && (
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued">
              <FormattedMessage
                id="xpack.queryLogs.overview.updated"
                defaultMessage="Updated {time}"
                values={{
                  time: new Date(summary.to).toLocaleTimeString(i18n.getLocale(), {
                    timeZone: getIntlTimeZone(timeZone),
                  }),
                }}
              />
            </EuiText>
          </EuiFlexItem>
        )}
        {(clusters.length > 1 || query.clusterUuid) && (
          <EuiFlexItem grow={false}>
            <EuiSelect
              compressed
              aria-label={i18n.translate('xpack.queryLogs.overview.cluster', {
                defaultMessage: 'Cluster',
              })}
              options={[
                {
                  value: '',
                  text: i18n.translate('xpack.queryLogs.overview.allClusters', {
                    defaultMessage: 'All clusters',
                  }),
                },
                ...options,
              ]}
              value={query.clusterUuid ?? ''}
              onChange={(event) =>
                setQuery({ ...query, clusterUuid: event.target.value || undefined })
              }
            />
          </EuiFlexItem>
        )}
        <EuiFlexItem grow={false}>
          <EuiSelect
            compressed
            aria-label={i18n.translate('xpack.queryLogs.overview.range', {
              defaultMessage: 'Time range',
            })}
            options={[...ranges]}
            value={query.range}
            onChange={(event) => {
              const range = ranges.find(({ value }) => value === event.target.value);
              if (range) setQuery({ ...query, range: range.value, to: Date.now() });
            }}
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            size="s"
            iconType="refresh"
            isLoading={status === 'loading'}
            onClick={() => setQuery({ ...query, to: Date.now() })}
          >
            <FormattedMessage id="xpack.queryLogs.overview.refresh" defaultMessage="Refresh" />
          </EuiButtonEmpty>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiSwitch
            compressed
            label={backgroundLabel}
            labelProps={{ id: 'queryLogsBackgroundLabel' }}
            checked={Boolean(query.includeBackground)}
            onChange={({ target }) =>
              setQuery({ ...query, includeBackground: target.checked || undefined })
            }
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiIconTip
            aria-label={backgroundLabel}
            content={i18n.translate('xpack.queryLogs.overview.includeBackgroundTooltip', {
              defaultMessage:
                "Kibana's built-in account and Elastic components search behind the scenes. They're hidden so the page can focus on users and applications.",
            })}
          />
        </EuiFlexItem>
        {summary && !query.includeBackground && (
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued">
              <FormattedMessage
                id="xpack.queryLogs.overview.hiddenDescription"
                defaultMessage="{count, plural, one {# background query hidden} other {# background queries hidden}}, {problems, number} with problems"
                values={{ count: summary.hidden, problems: summary.hiddenProblems }}
              />
            </EuiText>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      <EuiSpacer size="l" />
      {status === 'error' && (
        <>
          <KbnDangerCallout
            announceOnMount
            title={
              summary
                ? i18n.translate('xpack.queryLogs.overview.refreshError', {
                    defaultMessage: 'Unable to refresh query logs. Showing previous results.',
                  })
                : i18n.translate('xpack.queryLogs.overview.loadError', {
                    defaultMessage:
                      'Unable to load query performance. Select Refresh to try again.',
                  })
            }
          />
          <EuiSpacer size="m" />
        </>
      )}
      {status === 'loading' && !summary && (
        <EuiLoadingSpinner
          aria-label={i18n.translate('xpack.queryLogs.overview.loading', {
            defaultMessage: 'Loading query performance',
          })}
        />
      )}
      {summary?.total === 0 && (
        <>
          <EuiPanel color="subdued" paddingSize="m">
            <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiIcon type="info" aria-hidden={true} />
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiText size="s">
                  {!query.includeBackground && summary.hidden > 0 ? (
                    <FormattedMessage
                      id="xpack.queryLogs.overview.onlyBackgroundEmpty"
                      defaultMessage="No queries to show. Turn on Include background activity to view the background queries logged for this selection."
                    />
                  ) : (
                    <FormattedMessage
                      id="xpack.queryLogs.overview.empty"
                      defaultMessage="No query logs found for this selection. Try a different time range."
                    />
                  )}
                </EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiPanel>
          <EuiSpacer size="m" />
        </>
      )}
      {summary && (
        <>
          <SummaryCards summary={summary} onSelect={showQueries} />
          <EuiSpacer size="m" />
          <EuiPanel hasBorder hasShadow={false}>
            <PerformanceChart summary={summary} timeZone={timeZone} />
          </EuiPanel>
          <EuiSpacer size="l" />
          <EuiTabs aria-label={PLUGIN_NAME}>
            <EuiTab
              id="recentQueriesTab"
              aria-controls="recentQueriesPanel"
              isSelected={!showSources}
              onClick={() => setShowSources(false)}
            >
              {recentQueriesTitle}
            </EuiTab>
            <EuiTab
              id="sourcesTab"
              aria-controls="sourcesPanel"
              isSelected={showSources}
              onClick={() => setShowSources(true)}
            >
              {sourcesTitle}
            </EuiTab>
          </EuiTabs>
          <EuiSpacer size="m" />
          <div
            id="recentQueriesPanel"
            ref={recentPanel}
            tabIndex={-1}
            role="tabpanel"
            aria-labelledby="recentQueriesTab"
            hidden={showSources}
          >
            {!showSources && (
              <RecentQueries
                discoverLocator={discoverLocator}
                http={http}
                scope={{ ...query, to: summary.to }}
                timeZone={timeZone}
                options={listOptions}
                onOptionsChange={setListOptions}
              />
            )}
          </div>
          <div id="sourcesPanel" role="tabpanel" aria-labelledby="sourcesTab" hidden={!showSources}>
            {showSources && (
              <Sources
                http={http}
                scope={{ ...query, to: summary.to }}
                onViewQueries={showSourceQueries}
              />
            )}
          </div>
        </>
      )}
    </>
  );
};
