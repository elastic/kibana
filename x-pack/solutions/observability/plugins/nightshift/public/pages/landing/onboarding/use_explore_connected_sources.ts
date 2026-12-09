/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useRef } from 'react';
import {
  DATA_SCAN_CONNECTOR_ID,
  DATA_SCAN_SOURCE,
  type ScanSource,
} from '@kbn/nightshift-investigations-plugin/common';
import { useConnectorsByType } from '../../../data/sandbox_connectors/use_connectors_by_type';
import {
  getImportSource,
  withHttpPresets,
} from '../../../components/entities/sandbox_connector/http_presets';
import { shouldStartOnCheckIn } from '../../../data/source_scan/should_start_on_check_in';
import { useScans } from '../../../data/source_scan/use_scans';
import { useStartDataScan } from '../../../data/source_scan/use_start_data_scan';
import { useKibana } from '../../../hooks/use_kibana';
import { adoptSessionScans } from '../../../components/entities/sandbox_connector/use_scan_feed';
import { useStartSourceScan } from '../../../data/source_scan/use_source_scan';

const ES_CONNECTOR_TYPE = '.elasticsearch';

/** The source a connector type is scanned as: the native importers, and Elasticsearch. */
const scanSourceOfType = (typeId: string): ScanSource | undefined =>
  typeId === ES_CONNECTOR_TYPE ? DATA_SCAN_SOURCE : undefined;

/**
 * Arriving on "Connect other sources" starts exploring at once: the local data scan, and every
 * connected connector of a scannable type (assigned to the agent or not): GitHub, PagerDuty,
 * Rootly, and Elasticsearch connectors added on "Add data" (source `elasticsearch`, started with
 * the connector's id). Runs once per mount, once everything has loaded, so it covers arriving by
 * Continue, from the checklist or after a reload. Every source ends up on the graph: a running
 * scan is joined, a recently finished one is adopted while the server still holds its feed and
 * scanned again once it does not. Fire and forget: nothing throws into render.
 */
export const useExploreConnectedSources = (): void => {
  const { groups, isLoading: connectorsLoading, agent } = useConnectorsByType();
  const { connectors: scans, isLoading: scansLoading } = useScans();
  const { startDataScan, status: dataStatus, isLoading: dataLoading } = useStartDataScan();
  const { startScan } = useStartSourceScan();
  const client = useKibana().services.nightshiftInvestigations?.investigationsClient;
  const dataDone = useRef(false);
  const done = useRef(false);

  const adoptOrRescan = async (scanId: string, rescan: () => void) => {
    try {
      const feed = await client?.fetch('GET /internal/nightshift/scans/_feed', {
        signal: null,
        params: { query: { scan_ids: scanId, limit: 1 } },
      });
      if (feed && feed.nodes.length > 0) {
        adoptSessionScans([scanId]);
        return;
      }
    } catch {
      // No feed to read: scan again.
    }
    rescan();
  };

  // The local data scan is not tied to a connector or to a connected data source: only its own
  // dedupe (running, fresh) applies, so it never waits for the connectors.
  useEffect(() => {
    if (dataLoading || dataDone.current) return;
    dataDone.current = true;
    try {
      const { reason } = startDataScan();
      if (reason === 'fresh' && dataStatus) {
        void adoptOrRescan(dataStatus.scan_id, () =>
          startScan(DATA_SCAN_SOURCE, DATA_SCAN_CONNECTOR_ID)
        );
      }
    } catch {
      // Exploring is a bonus; the step works without it.
    }
  }, [dataLoading, startDataScan, dataStatus]);

  const ready = !connectorsLoading && !scansLoading;

  useEffect(() => {
    if (!ready || done.current) return;
    done.current = true;
    const run = (source: ScanSource, connectorId: string) => {
      try {
        startScan(source, connectorId, { checkFirst: source !== DATA_SCAN_SOURCE });
      } catch {
        // Exploring is a bonus; the step works without it.
      }
    };
    // Every connector of a scannable type, assigned to the agent or not: all feed the graph.
    for (const group of withHttpPresets(groups, agent.assignedIds)) {
      const source = getImportSource(group) ?? scanSourceOfType(group.actionType.id);
      if (!source) continue;
      for (const connector of group.connectors) {
        const latest = scans.find(
          (entry) => entry.source === source && entry.connector_id === connector.id
        )?.latest;
        const { start, reason } = shouldStartOnCheckIn({
          latestScan: latest,
          connectorId: connector.id,
          now: Date.now(),
          inFlight: false,
        });
        if (start) {
          run(source, connector.id);
        } else if (reason === 'fresh' && latest) {
          // Finished recently: its picture is used if the server still has the feed, else the
          // source is scanned again so it shows on the graph. A running scan is joined as it is.
          void adoptOrRescan(latest.scan_id, () => run(source, connector.id));
        }
      }
    }
  }, [ready, groups, agent.assignedIds, scans, startScan, client]);
};
