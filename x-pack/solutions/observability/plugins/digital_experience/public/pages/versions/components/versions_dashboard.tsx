/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiLoadingChart } from '@elastic/eui';
import type { DashboardApi } from '@kbn/dashboard-plugin/public';
import { i18n } from '@kbn/i18n';
import { PortableDashboard } from '../../../components/portable_dashboard';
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

/** The versions panels of one application in a dashboard. */
export function VersionsDashboard({
  serviceName,
  environment,
  timeRange,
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

  // The panels' queries embed the indices, so the dashboard waits for them instead of being
  // mounted on this cluster's alone and again once the remote clusters arrive.
  if (isIndicesLoading) {
    return <EuiLoadingChart size="l" />;
  }

  return (
    <PortableDashboard
      dashboardKey={[serviceName, environment ?? '', indices.logs].join('|')}
      panels={'panels' in result ? result.panels : undefined}
      buildError={'error' in result ? result.error : undefined}
      title={savedTitleOf(serviceName, environment)}
      description={VERSIONS_DESCRIPTION}
      timeRange={timeRange}
      refreshCount={refreshCount}
      onApiChange={onApiChange}
      errorTitle={LOAD_FAILURE_TITLE}
      errorTestSubj="digitalExperienceVersionsDashboardError"
    />
  );
}
