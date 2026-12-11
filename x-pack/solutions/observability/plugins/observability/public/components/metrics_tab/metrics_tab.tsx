/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiToolTip,
  type EuiSwitchEvent,
} from '@elastic/eui';
import type { AggregateQuery, Filter, TimeRange } from '@kbn/es-query';
import type { HttpStart, IUiSettingsClient } from '@kbn/core/public';
import type { DiscoverAppLocatorParams } from '@kbn/discover-plugin/common';
import {
  METRICS_GRID_SETTINGS_DEFAULTS,
  METRICS_GRID_SORT_DEFAULTS,
  type MetricsGridSettings,
  type MetricsGridSort,
} from '@kbn/discover-utils';
import type { Storage } from '@kbn/kibana-utils-browser';
import type { LocatorPublic } from '@kbn/share-plugin/public';
import { EsqlSource, getOrRegisterEsqlDataView } from '@kbn/data-source';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout } from '@kbn/ui-callout';
import {
  UnifiedMetricsExperienceGrid,
  type UnifiedMetricsGridProps,
} from '@kbn/unified-chart-section-viewer';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ReplaySubject } from 'rxjs';
import { enableLegacyMetricsTabs } from '../../../common/ui_settings_keys';

const DYNAMIC_METRICS_STORAGE_KEY_PREFIX = 'observability:metricsTabs:useDynamicMetrics';

export interface ObservabilityMetricsTabProps {
  legacyMetrics?: React.ReactNode;
  query: string | undefined;
  relativeTimeRange: TimeRange;
  timeRange: TimeRange;
  filters?: Filter[];
  services: UnifiedMetricsGridProps['services'];
  storage: Storage;
  http: HttpStart;
  profileId: string;
  preferenceKey: string;
  discoverLocator?: LocatorPublic<DiscoverAppLocatorParams>;
  refreshKey?: string | number;
  isVisible?: boolean;
  externalServices?: UnifiedMetricsGridProps['externalServices'];
  toolbarControls?: React.ReactNode;
}

const EMPTY_ACTIONS: UnifiedMetricsGridProps['actions'] = {};

const renderToggleActions = () => undefined;

export const LegacyMetricsToggle = ({
  legacyMetrics,
  metrics,
  storage,
  uiSettings,
  preferenceKey,
  toolbarControls,
}: {
  legacyMetrics?: React.ReactNode;
  metrics: React.ReactNode;
  storage: Storage;
  uiSettings: IUiSettingsClient;
  preferenceKey: string;
  toolbarControls?: React.ReactNode;
}) => {
  const legacyToggleEnabled =
    legacyMetrics !== undefined && (uiSettings.get<boolean>(enableLegacyMetricsTabs) ?? false);
  const storageKey = `${DYNAMIC_METRICS_STORAGE_KEY_PREFIX}:${preferenceKey}`;
  const [useDynamicMetrics, setUseDynamicMetrics] = useState(() => {
    const storedValue = storage.get(storageKey);
    return typeof storedValue === 'boolean' ? storedValue : !legacyToggleEnabled;
  });

  const onToggle = (event: EuiSwitchEvent) => {
    const checked = event.target.checked;
    storage.set(storageKey, checked);
    setUseDynamicMetrics(checked);
  };

  if (!legacyToggleEnabled && !toolbarControls) {
    return <>{metrics}</>;
  }

  return (
    <>
      <EuiFlexGroup
        alignItems="center"
        justifyContent={toolbarControls ? 'spaceBetween' : 'flexEnd'}
        gutterSize="s"
        responsive={false}
      >
        {toolbarControls && <EuiFlexItem grow={false}>{toolbarControls}</EuiFlexItem>}
        {legacyToggleEnabled && (
          <EuiFlexItem grow={false}>
            <EuiToolTip
              content={i18n.translate('xpack.observability.metricsTab.dynamicMetricsTooltip', {
                defaultMessage:
                  'Turn on to explore all available metrics and dimensions. Turn off to restore the legacy metrics dashboards. Set `observability:enableLegacyMetricsTabs` to `false` in Advanced Settings to hide this switch.',
              })}
            >
              <EuiSwitch
                compressed
                checked={useDynamicMetrics}
                label={
                  <EuiText size="xs">
                    {i18n.translate('xpack.observability.metricsTab.dynamicMetricsToggle', {
                      defaultMessage: 'Explore metrics',
                    })}
                  </EuiText>
                }
                onChange={onToggle}
              />
            </EuiToolTip>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      {useDynamicMetrics || !legacyToggleEnabled ? metrics : legacyMetrics}
    </>
  );
};

const MetricsExperience = ({
  query,
  relativeTimeRange,
  timeRange,
  services,
  http,
  profileId,
  discoverLocator,
  filters = [],
  refreshKey,
  isVisible = true,
  externalServices,
}: Omit<ObservabilityMetricsTabProps, 'legacyMetrics' | 'storage' | 'preferenceKey'>) => {
  const [gridSettings, setGridSettings] = useState<MetricsGridSettings>(
    METRICS_GRID_SETTINGS_DEFAULTS
  );
  const [metricsSort, setMetricsSort] = useState<MetricsGridSort>(METRICS_GRID_SORT_DEFAULTS);
  const [dataSource, setDataSource] = useState<EsqlSource>();
  const [error, setError] = useState<Error>();
  const [fetch$] = useState<UnifiedMetricsGridProps['fetch$']>(
    () => new ReplaySubject<Parameters<UnifiedMetricsGridProps['fetch$']['next']>[0]>(1)
  );
  const onGridSettingsChange = useCallback((update: Partial<MetricsGridSettings>) => {
    setGridSettings((currentSettings) => ({ ...currentSettings, ...update }));
  }, []);
  const actions = useMemo<UnifiedMetricsGridProps['actions']>(() => {
    if (!discoverLocator || !query) {
      return EMPTY_ACTIONS;
    }

    const exploreInDiscover: NonNullable<
      UnifiedMetricsGridProps['actions']['exploreInDiscover']
    > = ({ query: discoverQuery, timeRange: discoverTimeRange }) => {
      void discoverLocator.navigate({
        query: discoverQuery,
        timeRange: discoverTimeRange ?? relativeTimeRange,
        filters,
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
  }, [discoverLocator, filters, query, relativeTimeRange]);

  useEffect(() => {
    if (!query) {
      return;
    }

    let isCurrent = true;
    setDataSource(undefined);
    setError(undefined);

    EsqlSource.create({
      query,
      http,
      timeRange: relativeTimeRange,
    })
      .then(async (source) => {
        await getOrRegisterEsqlDataView(services.dataViews, source);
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
  }, [http, query, relativeTimeRange, services.dataViews]);

  const fetchParams = useMemo<UnifiedMetricsGridProps['fetchParams'] | undefined>(() => {
    if (!query || !dataSource) {
      return undefined;
    }

    const columnsMap: NonNullable<UnifiedMetricsGridProps['fetchParams']['columnsMap']> = {};
    dataSource.resultColumns.forEach((column) => {
      columnsMap[column.id] = column;
    });

    return {
      requestAdapter: undefined,
      searchSessionId: services.data.search.session.getSessionId(),
      abortController: new AbortController(),
      dataSource,
      query: { esql: query } as AggregateQuery,
      filters,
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
  }, [dataSource, filters, query, relativeTimeRange, services.data.search.session, timeRange]);

  useEffect(() => {
    if (!fetchParams) {
      return;
    }

    fetch$.next({
      fetchParams,
      lensVisServiceState: undefined,
    });

    return () => fetchParams.abortController?.abort();
  }, [fetch$, fetchParams]);

  if (error) {
    return (
      <KbnDangerCallout
        announceOnMount
        title={i18n.translate('xpack.observability.metricsTab.loadErrorTitle', {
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
      profileId={profileId}
      externalServices={externalServices}
      fetch$={fetch$}
      fetchParams={fetchParams}
      gridSettings={gridSettings}
      onGridSettingsChange={onGridSettingsChange}
      metricsSort={metricsSort}
      onMetricsSortChange={setMetricsSort}
      renderToggleActions={renderToggleActions}
      isComponentVisible={isVisible}
      isTabSelected={isVisible}
      key={`${profileId}-${refreshKey ?? 0}`}
    />
  );
};

export const ObservabilityMetricsTab = ({
  legacyMetrics,
  storage,
  preferenceKey,
  toolbarControls,
  ...metricsProps
}: ObservabilityMetricsTabProps) => {
  const metrics = <MetricsExperience {...metricsProps} />;

  return (
    <LegacyMetricsToggle
      key={preferenceKey}
      legacyMetrics={legacyMetrics}
      metrics={metrics}
      storage={storage}
      uiSettings={metricsProps.services.uiSettings}
      preferenceKey={preferenceKey}
      toolbarControls={toolbarControls}
    />
  );
};
