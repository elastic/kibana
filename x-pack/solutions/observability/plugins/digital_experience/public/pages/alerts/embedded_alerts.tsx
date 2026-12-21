/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import type { TimeRange } from '@kbn/es-query';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { EpisodesFilterState } from '@kbn/alerting-v2-common-queries';
import type { AlertingV2PublicStart } from '@kbn/alerting-v2-plugin/public';
import { closeAddToCaseModal } from '@kbn/alerting-v2-episodes-ui/components/add_to_case_modal';
import { EpisodesHistogram } from '@kbn/alerting-v2-episodes-ui/components/episodes_histogram';
import type { EpisodesHistogramServices } from '@kbn/alerting-v2-episodes-ui/components/episodes_histogram';
import { EpisodesKpis } from '@kbn/alerting-v2-episodes-ui/components/episodes_kpis';
import type { EpisodesKpisServices } from '@kbn/alerting-v2-episodes-ui/components/episodes_kpis';
import { EpisodesTable } from '@kbn/alerting-v2-episodes-ui/components/episodes_table';
import type { EpisodesTableServices } from '@kbn/alerting-v2-episodes-ui/components/episodes_table';
import { useAlertingEpisodesDataView } from '@kbn/alerting-v2-episodes-ui/hooks/use_alerting_episodes_data_view';
import { createObservabilityAlertingV2Host } from '@kbn/deeplinks-observability';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { useTimeRange } from '../../hooks/use_time_range';

type EmbeddedAlertsServices = EpisodesHistogramServices &
  EpisodesKpisServices &
  EpisodesTableServices;

const TABLE_MIN_HEIGHT = 240;
const TABLE_MAX_HEIGHT = 480;

function EmbeddedAlertsContent({ ruleIds }: { ruleIds: readonly string[] }) {
  const services = useKibana<EmbeddedAlertsServices>().services;
  const dataView = useAlertingEpisodesDataView({ services });
  const { timeRange: appTimeRange, setTimeRange } = useTimeRange();
  const [breakdownField, setBreakdownField] = useState<string | undefined>();

  const timeRange = useMemo<TimeRange>(
    () => ({ from: appTimeRange.rangeFrom, to: appTimeRange.rangeTo }),
    [appTimeRange.rangeFrom, appTimeRange.rangeTo]
  );
  const filterState = useMemo<EpisodesFilterState>(() => ({ ruleIds }), [ruleIds]);

  const handleTimeRangeChange = useCallback(
    (next: TimeRange) => setTimeRange({ rangeFrom: next.from, rangeTo: next.to }),
    [setTimeRange]
  );

  return (
    <EuiFlexGroup
      direction="column"
      gutterSize="m"
      data-test-subj="digitalExperienceEmbeddedAlerts"
    >
      <EuiFlexItem grow={false}>
        <EpisodesKpis services={services} filterState={filterState} timeRange={timeRange} />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EpisodesHistogram
          services={services}
          dataView={dataView}
          filterState={filterState}
          timeRange={timeRange}
          onTimeRangeChange={handleTimeRangeChange}
          breakdownField={breakdownField}
          onBreakdownFieldChange={setBreakdownField}
        />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EpisodesTable
          services={services}
          filterState={filterState}
          timeRange={timeRange}
          minHeight={TABLE_MIN_HEIGHT}
          maxHeight={TABLE_MAX_HEIGHT}
          showLimitedResultsNotice={false}
        />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}

/**
 * Universal Alerting's KPIs, histogram and episodes table, scoped to the episodes of the given
 * rules and following the Digital Experience time range.
 */
export function EmbeddedAlerts({
  alertingVTwo,
  ruleIds,
}: {
  alertingVTwo: AlertingV2PublicStart;
  ruleIds: readonly string[];
}) {
  const coreStart = useKibanaServices();
  const hostApp = useMemo(
    () => createObservabilityAlertingV2Host(alertingVTwo.createAlertingV2HostApp),
    [alertingVTwo]
  );

  // Add to case mounts its modal outside this tree, so it outlives the table without this.
  useEffect(() => closeAddToCaseModal, []);

  const { AlertsProvider } = alertingVTwo;

  return (
    <AlertsProvider coreStart={coreStart} hostApp={hostApp}>
      <EmbeddedAlertsContent ruleIds={ruleIds} />
    </AlertsProvider>
  );
}
