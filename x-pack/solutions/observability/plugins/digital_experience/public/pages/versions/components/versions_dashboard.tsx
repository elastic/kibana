/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EuiLoadingChart } from '@elastic/eui';
import type { DashboardApi, DashboardCreationOptions } from '@kbn/dashboard-plugin/public';
import { DashboardRenderer } from '@kbn/dashboard-plugin/public';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { useIndices } from '../../../hooks/use_indices';
import type { TimeRange } from '../../../hooks/use_time_range';
import { VERSIONS_DESCRIPTION } from '../versions_description';
import { buildVersionsPanels } from '../utils/versions_panels';

const LOAD_FAILURE_TITLE = i18n.translate('xpack.digitalExperience.versions.loadFailureTitle', {
  defaultMessage: 'Could not load the versions dashboard',
});

const savedTitleOf = (serviceName: string, environment: string | undefined): string =>
  environment
    ? i18n.translate('xpack.digitalExperience.versions.savedTitleWithEnvironment', {
        defaultMessage: '{serviceName} ({environment}) versions',
        values: { serviceName, environment },
      })
    : i18n.translate('xpack.digitalExperience.versions.savedTitle', {
        defaultMessage: '{serviceName} versions',
        values: { serviceName },
      });

const toError = (error: unknown): Error => (error instanceof Error ? error : new Error(`${error}`));

/**
 * The versions panels of one application in a dashboard, which is mounted anew for another
 * service or environment since their queries embed them.
 */
export function VersionsDashboard({
  serviceName,
  environment,
  timeRange: { rangeFrom, rangeTo },
  refreshCount,
  onApiChange,
}: {
  serviceName: string;
  /** `undefined` for all environments. */
  environment: string | undefined;
  timeRange: TimeRange;
  /** The dashboard refreshes each time this goes up. */
  refreshCount: number;
  /** Called with the dashboard's API once it loads, and with `undefined` when it goes away. */
  onApiChange?: (api: DashboardApi | undefined) => void;
}) {
  const [dashboard, setDashboard] = useState<DashboardApi | undefined>();
  const [handledRefreshCount, setHandledRefreshCount] = useState(refreshCount);
  // The dashboard the published API belongs to: a late cleanup of a replaced one must not clear it.
  const publishedForRef = useRef<string | undefined>();
  const { indices, isLoading: isIndicesLoading } = useIndices();

  const result = useMemo(() => {
    try {
      return {
        panels: buildVersionsPanels({ serviceName, environment: environment ?? '', indices }),
      };
    } catch (buildError) {
      return { error: toError(buildError) };
    }
  }, [serviceName, environment, indices]);
  const panels = 'panels' in result ? result.panels : undefined;
  const buildError = 'error' in result ? result.error : undefined;
  const dashboardKey = [serviceName, environment ?? '', indices.logs].join('|');

  useEffect(() => {
    dashboard?.setTimeRange({ from: rangeFrom, to: rangeTo });
  }, [dashboard, rangeFrom, rangeTo]);

  useEffect(() => {
    if (!dashboard || handledRefreshCount === refreshCount) {
      return;
    }
    setHandledRefreshCount(refreshCount);
    dashboard.forceRefresh();
  }, [dashboard, refreshCount, handledRefreshCount]);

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
        // The defaults of the save modal, which saves the panels as a dashboard.
        title: savedTitleOf(serviceName, environment),
        description: VERSIONS_DESCRIPTION,
      }),
    }),
    [panels, rangeFrom, rangeTo, serviceName, environment]
  );

  // The panels' queries embed the indices, so the dashboard waits for them instead of being
  // mounted on this cluster's alone and again once the remote clusters arrive.
  if (isIndicesLoading) {
    return <EuiLoadingChart size="l" />;
  }

  if (buildError || !panels) {
    return (
      <KbnDangerCallout
        announceOnMount
        title={LOAD_FAILURE_TITLE}
        text={buildError?.message}
        data-test-subj="digitalExperienceVersionsDashboardError"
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
