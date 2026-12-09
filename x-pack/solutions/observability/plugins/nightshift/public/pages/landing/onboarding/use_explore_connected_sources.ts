/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useRef } from 'react';
import type { ScanSource } from '@kbn/nightshift-investigations-plugin/common';
import { useConnectorsByType } from '../../../data/sandbox_connectors/use_connectors_by_type';
import {
  getImportSource,
  withHttpPresets,
} from '../../../components/entities/sandbox_connector/http_presets';
import { isTelemetryType } from '../../../components/entities/sandbox_connector/connect_sources_grid';
import { shouldStartOnCheckIn } from '../../../data/source_scan/should_start_on_check_in';
import { useScans } from '../../../data/source_scan/use_scans';
import { useStartDataScan } from '../../../data/source_scan/use_start_data_scan';
import { useStartSourceScan } from '../../../data/source_scan/use_source_scan';

/**
 * Arriving on "Connect other sources" starts exploring at once: every connected source gets its
 * scan, so the live map fills without a click. The connected sources are one list: the data
 * sources connected on "Add data" (their scan is the data scan) and every connected (assigned to
 * the agent) GitHub, PagerDuty or Rootly connector. Runs once per mount, once everything has
 * loaded, so it covers arriving by Continue, from the checklist or after a reload. Each scan keeps
 * its own dedupe: one that runs or finished well recently is left alone. Fire and forget: nothing
 * throws into render.
 */
export const useExploreConnectedSources = (): void => {
  const { groups, isLoading: connectorsLoading, agent } = useConnectorsByType();
  const { connectors: scans, isLoading: scansLoading } = useScans();
  const { startDataScan, isLoading: dataLoading } = useStartDataScan();
  const { startScan } = useStartSourceScan();
  const done = useRef(false);

  const ready = !connectorsLoading && !scansLoading && !dataLoading;

  useEffect(() => {
    if (!ready || done.current) return;
    done.current = true;
    const isAssigned = ({ id }: { id: string }) => agent.assignedIds.includes(id);
    const run = (start: () => void) => {
      try {
        start();
      } catch {
        // Exploring is a bonus; the step works without it.
      }
    };

    // Data sources connected on Add data: all of them are read by the one data scan.
    if (
      groups.some(
        ({ actionType, connectors }) =>
          isTelemetryType(actionType.id) && connectors.some(isAssigned)
      )
    ) {
      run(() => startDataScan());
    }

    const started = new Set<ScanSource>();
    for (const group of withHttpPresets(groups, agent.assignedIds)) {
      const source = getImportSource(group);
      const connector = group.connectors.find(isAssigned);
      if (!source || !connector || started.has(source)) continue;
      const latest = scans.find((entry) => entry.source === source)?.latest;
      const { start } = shouldStartOnCheckIn({
        latestScan: latest,
        connectorId: connector.id,
        now: Date.now(),
        inFlight: false,
      });
      if (!start) continue;
      started.add(source);
      run(() => startScan(source, connector.id, { checkFirst: true }));
    }
  }, [ready, groups, agent.assignedIds, scans, startDataScan, startScan]);
};
