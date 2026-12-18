/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { DashboardSection } from '@kbn/as-code-dashboard-schema';
import type { DashboardApi, DashboardCreationOptions } from '@kbn/dashboard-plugin/public';
import { DashboardRenderer } from '@kbn/dashboard-plugin/public';
import { KbnDangerCallout } from '@kbn/ui-callout';
import type { TimeRange } from '../hooks/use_time_range';

/**
 * The panels of an application in a portable dashboard, in view mode, that the page can save as a
 * Kibana dashboard. It is mounted anew for another `dashboardKey`, as the panels' queries embed what
 * the key names (the service, the environment and the indices).
 */
export function PortableDashboard({
  dashboardKey,
  panels,
  buildError,
  title,
  description,
  timeRange: { rangeFrom, rangeTo },
  refreshCount,
  onApiChange,
  errorTitle,
  errorTestSubj,
}: {
  dashboardKey: string;
  /** `undefined` when they could not be built, with `buildError` saying why. */
  panels: DashboardSection[] | undefined;
  buildError?: Error;
  /** The defaults of the save modal. */
  title: string;
  description: string;
  timeRange: TimeRange;
  /** The dashboard refreshes each time this goes up. */
  refreshCount: number;
  /** Called with the dashboard's API once it loads, and with `undefined` when it goes away. */
  onApiChange?: (api: DashboardApi | undefined) => void;
  errorTitle: string;
  errorTestSubj: string;
}) {
  const [dashboard, setDashboard] = useState<DashboardApi | undefined>();
  const handledRefreshCount = useRef(refreshCount);
  // The dashboard the published API belongs to: a late cleanup of a replaced one must not clear it.
  const publishedForRef = useRef<string | undefined>();

  useEffect(() => {
    dashboard?.setTimeRange({ from: rangeFrom, to: rangeTo });
  }, [dashboard, rangeFrom, rangeTo]);

  useEffect(() => {
    if (!dashboard || handledRefreshCount.current === refreshCount) {
      return;
    }
    handledRefreshCount.current = refreshCount;
    dashboard.forceRefresh();
  }, [dashboard, refreshCount]);

  const onApiAvailable = useCallback(
    (api: DashboardApi) => {
      // A dashboard without a saved object starts in edit mode whatever its initial input says.
      api.setViewMode('view');
      publishedForRef.current = dashboardKey;
      setDashboard(api);
      onApiChange?.(api);
    },
    [dashboardKey, onApiChange]
  );

  const onApiCleanup = useCallback(() => {
    if (publishedForRef.current === dashboardKey) {
      setDashboard(undefined);
      onApiChange?.(undefined);
    }
  }, [dashboardKey, onApiChange]);

  const getCreationOptions = useCallback(
    async (): Promise<DashboardCreationOptions> => ({
      useControlsIntegration: false,
      getInitialInput: () => ({
        panels,
        time_range: { from: rangeFrom, to: rangeTo },
        title,
        description,
      }),
    }),
    [panels, rangeFrom, rangeTo, title, description]
  );

  if (buildError || !panels) {
    return (
      <KbnDangerCallout
        announceOnMount
        title={errorTitle}
        text={buildError?.message}
        data-test-subj={errorTestSubj}
      />
    );
  }

  return (
    <DashboardRenderer
      key={dashboardKey}
      getCreationOptions={getCreationOptions}
      onApiAvailable={onApiAvailable}
      onApiCleanup={onApiCleanup}
    />
  );
}
