/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiTabs, EuiTab, EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  buildMetricsEsqlQuery,
  ObservabilityMetricsTab,
  type MetricsEsqlCondition,
} from '@kbn/observability-plugin/public';
import { useLazyRef } from '../../../../../hooks/use_lazy_ref';
import { MetricsGrid } from './metrics/metrics_grid';
import { AlertsTabContent } from './alerts';

import { AlertsTabBadge } from './alerts_tab_badge';
import { TabIds, useTabId } from '../../hooks/use_tab_id';
import { LogsTabContent } from './logs';
import { useUnifiedSearchContext } from '../../hooks/use_unified_search';
import { useHostsTableContext } from '../../hooks/use_hosts_table';
import { useMetricsDataViewContext } from '../../../../../containers/metrics_source';
import { useMetricsExperienceServices } from '../../../../../hooks/use_metrics_experience_services';
import { useReloadRequestTimeContext } from '../../../../../hooks/use_reload_request_time';
import { HOST_NAME_FIELD } from '../../../../../../common/constants';

const tabs = [
  {
    id: TabIds.METRICS,
    name: i18n.translate('xpack.infra.hostsViewPage.tabs.metricsCharts.title', {
      defaultMessage: 'Metrics',
    }),
    'data-test-subj': 'hostsView-tabs-metrics',
  },
  {
    id: TabIds.LOGS,
    name: i18n.translate('xpack.infra.hostsViewPage.tabs.logs.title', {
      defaultMessage: 'Logs',
    }),
    'data-test-subj': 'hostsView-tabs-logs',
  },
  {
    id: TabIds.ALERTS,
    name: i18n.translate('xpack.infra.hostsViewPage.tabs.alerts.title', {
      defaultMessage: 'Alerts',
    }),
    append: <AlertsTabBadge />,
    'data-test-subj': 'hostsView-tabs-alerts',
  },
];

export const Tabs = () => {
  const { searchCriteria, parsedDateRange } = useUnifiedSearchContext();
  const { currentPage } = useHostsTableContext();
  const { metricsView } = useMetricsDataViewContext();
  const { metricsServices, storage, http, externalServices, discoverLocator } =
    useMetricsExperienceServices();
  const { reloadRequestTime } = useReloadRequestTimeContext();
  const [selectedTabId, setSelectedTabId] = useTabId(tabs[0].id);
  // This map allow to keep track of which tabs content have been rendered the first time.
  // We need it in order to load a tab content only if it gets clicked, and then keep it in the DOM for performance improvement.
  const renderedTabsSet = useLazyRef(() => new Set([selectedTabId]));
  const metricsQuery = useMemo(() => {
    const indexPattern = metricsView?.dataViewReference.getIndexPattern();
    if (!indexPattern) {
      return undefined;
    }

    const conditions: MetricsEsqlCondition[] =
      currentPage.length > 0
        ? [
            {
              type: 'in',
              field: HOST_NAME_FIELD,
              values: currentPage.map(({ name }) => name),
            },
          ]
        : [];
    const kql =
      typeof searchCriteria.query.query === 'string' ? searchCriteria.query.query : undefined;

    return buildMetricsEsqlQuery({ indexPattern, conditions, kql });
  }, [currentPage, metricsView?.dataViewReference, searchCriteria.query.query]);

  const tabEntries = tabs.map((tab, index) => (
    <EuiTab
      {...tab}
      key={index}
      onClick={() => {
        if (tab.id === selectedTabId) return;

        // On a tab click, mark the tab content as allowed to be rendered except for the logs tab.
        if (tab.id !== TabIds.LOGS) {
          renderedTabsSet.current.add(tab.id);
        }

        setSelectedTabId(tab.id);
      }}
      isSelected={tab.id === selectedTabId}
      append={tab.append}
    >
      {tab.name}
    </EuiTab>
  ));

  return (
    <>
      <EuiTabs>{tabEntries}</EuiTabs>
      <EuiSpacer />
      {renderedTabsSet.current.has(TabIds.METRICS) && (
        <div hidden={selectedTabId !== TabIds.METRICS}>
          <ObservabilityMetricsTab
            legacyMetrics={<MetricsGrid />}
            query={metricsQuery}
            relativeTimeRange={searchCriteria.dateRange}
            timeRange={parsedDateRange}
            filters={[...searchCriteria.filters, ...searchCriteria.panelFilters]}
            services={metricsServices}
            storage={storage}
            http={http}
            profileId="infra-hosts-metrics"
            preferenceKey="hosts"
            discoverLocator={discoverLocator}
            refreshKey={reloadRequestTime}
            isVisible={selectedTabId === TabIds.METRICS}
            externalServices={externalServices}
          />
        </div>
      )}
      {selectedTabId === TabIds.LOGS && <LogsTabContent />}
      {renderedTabsSet.current.has(TabIds.ALERTS) && (
        <div hidden={selectedTabId !== TabIds.ALERTS}>
          <AlertsTabContent />
        </div>
      )}
    </>
  );
};
