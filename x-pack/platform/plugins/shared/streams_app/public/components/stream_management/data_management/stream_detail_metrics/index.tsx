/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiFlexItem, EuiLoadingSpinner } from '@elastic/eui';
import { DISCOVER_APP_LOCATOR } from '@kbn/deeplinks-analytics';
import { EsqlSource, getOrRegisterEsqlDataView } from '@kbn/data-source';
import type { DiscoverAppLocatorParams } from '@kbn/discover-plugin/common';
import { i18n } from '@kbn/i18n';
import { Storage } from '@kbn/kibana-utils-browser';
import type { UnifiedHistogramServices } from '@kbn/unified-histogram';
import { UnifiedMetricsExperienceGrid } from '@kbn/unified-chart-section-viewer';
import type { UnifiedMetricsGridProps } from '@kbn/unified-chart-section-viewer';
import {
  METRICS_GRID_SETTINGS_DEFAULTS,
  METRICS_GRID_SORT_DEFAULTS,
  type MetricsGridSettings,
  type MetricsGridSort,
} from '@kbn/discover-utils';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { esql } from '@elastic/esql';
import type { Filter } from '@kbn/es-query';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ReplaySubject } from 'rxjs';
import { useKibana } from '../../../../hooks/use_kibana';
import { useTimeRange } from '../../../../hooks/use_time_range';

const EMPTY_ACTIONS: UnifiedMetricsGridProps['actions'] = {};
const renderToggleActions = () => undefined;
const EMPTY_FILTERS: Filter[] = [];

export function StreamDetailMetrics({ streamName }: { streamName: string }) {
  const {
    core,
    dependencies: {
      start: {
        data,
        dataViews,
        discoverShared,
        fieldFormats,
        fieldsMetadata,
        lens,
        share,
        uiActions,
      },
    },
  } = useKibana();
  const { rangeFrom, rangeTo, start, end } = useTimeRange();
  const relativeTimeRange = useMemo(() => ({ from: rangeFrom, to: rangeTo }), [rangeFrom, rangeTo]);
  const timeRange = useMemo(() => ({ from: start, to: end }), [end, start]);
  const query = useMemo(() => esql.ts(streamName).print(), [streamName]);
  const [storage] = useState(() => new Storage(window.localStorage));
  const [gridSettings, setGridSettings] = useState<MetricsGridSettings>(
    METRICS_GRID_SETTINGS_DEFAULTS
  );
  const [metricsSort, setMetricsSort] = useState<MetricsGridSort>(METRICS_GRID_SORT_DEFAULTS);
  const [dataSource, setDataSource] = useState<EsqlSource>();
  const [error, setError] = useState<Error>();
  const [fetch$] = useState<UnifiedMetricsGridProps['fetch$']>(
    () => new ReplaySubject<Parameters<UnifiedMetricsGridProps['fetch$']['next']>[0]>(1)
  );

  const services = useMemo<UnifiedHistogramServices>(
    () => ({
      data,
      uiActions,
      uiSettings: core.uiSettings,
      fieldFormats,
      lens,
      storage,
      capabilities: core.application.capabilities,
      dataViews,
      fieldsMetadata,
      analytics: core.analytics,
    }),
    [
      core.analytics,
      core.application.capabilities,
      core.uiSettings,
      data,
      dataViews,
      fieldFormats,
      fieldsMetadata,
      lens,
      storage,
      uiActions,
    ]
  );

  const discoverLocator = share.url.locators.get<DiscoverAppLocatorParams>(DISCOVER_APP_LOCATOR);
  const onGridSettingsChange = useCallback((update: Partial<MetricsGridSettings>) => {
    setGridSettings((currentSettings) => ({ ...currentSettings, ...update }));
  }, []);
  const actions = useMemo<UnifiedMetricsGridProps['actions']>(() => {
    if (!discoverLocator) {
      return EMPTY_ACTIONS;
    }

    const exploreInDiscover: NonNullable<
      UnifiedMetricsGridProps['actions']['exploreInDiscover']
    > = ({ query: discoverQuery, timeRange: discoverTimeRange }) => {
      void discoverLocator.navigate({
        query: discoverQuery,
        timeRange: discoverTimeRange ?? relativeTimeRange,
      });
    };

    return {
      exploreInDiscover,
      viewGridInDiscover: () =>
        exploreInDiscover({
          query: { esql: query },
          timeRange: relativeTimeRange,
        }),
    };
  }, [discoverLocator, query, relativeTimeRange]);

  useEffect(() => {
    let isCurrent = true;
    setDataSource(undefined);
    setError(undefined);

    EsqlSource.create({
      query,
      http: core.http,
      timeRange: relativeTimeRange,
    })
      .then(async (source) => {
        await getOrRegisterEsqlDataView(dataViews, source);
        if (isCurrent) {
          setDataSource(source);
        }
      })
      .catch((reason: Error) => {
        if (isCurrent) {
          setError(reason);
        }
      });

    return () => {
      isCurrent = false;
    };
  }, [core.http, dataViews, query, relativeTimeRange]);

  const fetchParams = useMemo<UnifiedMetricsGridProps['fetchParams'] | undefined>(() => {
    if (!dataSource) {
      return undefined;
    }

    const columnsMap: NonNullable<UnifiedMetricsGridProps['fetchParams']['columnsMap']> = {};
    dataSource.resultColumns.forEach((column) => {
      columnsMap[column.id] = column;
    });

    return {
      requestAdapter: undefined,
      searchSessionId: data.search.session.getSessionId(),
      abortController: new AbortController(),
      dataSource,
      query: { esql: query },
      filters: EMPTY_FILTERS,
      timeRange,
      relativeTimeRange,
      esqlVariables: [],
      lastReloadRequestTime: Date.now(),
      isTimeBased: dataSource.isTimeBased() && !dataSource.isRollup(),
      columns: dataSource.resultColumns,
      columnsMap,
      breakdown: undefined,
      timeInterval: 'auto',
    };
  }, [data.search.session, dataSource, query, relativeTimeRange, timeRange]);

  useEffect(() => {
    if (!fetchParams) {
      return;
    }

    fetch$.next({ fetchParams, lensVisServiceState: undefined });
    return () => fetchParams.abortController?.abort();
  }, [fetch$, fetchParams]);

  if (error) {
    return (
      <KbnDangerCallout
        announceOnMount
        title={i18n.translate('xpack.streams.metrics.loadErrorTitle', {
          defaultMessage: 'Unable to load metrics',
        })}
        text={error.message}
      />
    );
  }

  if (!fetchParams) {
    return (
      <EuiFlexGroup justifyContent="center">
        <EuiFlexItem grow={false}>
          <EuiLoadingSpinner size="xl" />
        </EuiFlexItem>
      </EuiFlexGroup>
    );
  }

  return (
    <UnifiedMetricsExperienceGrid
      services={services}
      actions={actions}
      profileId="streams-metrics"
      externalServices={{
        discoverShared,
        dataViews,
        notifications: core.notifications,
        docLinks: core.docLinks,
        featureFlags: core.featureFlags,
      }}
      fetch$={fetch$}
      fetchParams={fetchParams}
      gridSettings={gridSettings}
      onGridSettingsChange={onGridSettingsChange}
      metricsSort={metricsSort}
      onMetricsSortChange={setMetricsSort}
      renderToggleActions={renderToggleActions}
      isComponentVisible
      isTabSelected
    />
  );
}
