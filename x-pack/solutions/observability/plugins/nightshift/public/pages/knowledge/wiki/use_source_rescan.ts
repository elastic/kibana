/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo, useState } from 'react';
import { i18n } from '@kbn/i18n';
import { DATA_SCAN_CONNECTOR_ID } from '@kbn/nightshift-investigations-plugin/common';
import { useFetchSandboxConnectors } from '../../../data/sandbox_connectors/use_fetch_sandbox_connectors';
import { useScans, useStartScan } from '../../../data/source_scan/use_scans';
import { useKibana } from '../../../hooks/use_kibana';
import { getConnectedSources, type ConnectedSource } from './connected_sources';

/** How often the wiki is read again while a scan of a source it is filtered to runs. */
export const WIKI_SCAN_REFETCH_MS = 2500;

/**
 * The space's connected sources, which of them scan right now, and a way to scan one again. The
 * reads are the ones Settings and the header already make, so nothing new is polled.
 */
export const useSourceRescan = () => {
  const { data, isLoading } = useFetchSandboxConnectors();
  const { connectors: scans } = useScans();
  const { start, isStarting } = useStartScan();
  const { notifications } = useKibana().services;
  const [startingId, setStartingId] = useState<string | undefined>();

  // The connectors are the ones the Settings table lists. The cluster's own data is a row once its
  // scan exists (it has no connector).
  const hasDataScan = scans.some(({ connector_id: id }) => id === DATA_SCAN_CONNECTOR_ID);
  const sources = useMemo(
    () => getConnectedSources(data?.connectors ?? [], { hasDataScan }),
    [data, hasDataScan]
  );
  // Running scans by connector, so each row spins for its own connector only.
  const runningKeys = useMemo(
    () =>
      new Set(
        scans
          .filter(({ latest }) => latest.state === 'running')
          .map((scan) => `${scan.source}|${scan.connector_id}`)
      ),
    [scans]
  );
  const runningIds = useMemo(
    () =>
      new Set<string>(
        scans.filter(({ latest }) => latest.state === 'running').map((s) => s.source)
      ),
    [scans]
  );

  const rescan = useCallback(
    (source: ConnectedSource, name: string) => {
      if (!source.scanSource || !source.connectorId) return;
      setStartingId(source.key);
      start(source.scanSource, source.connectorId);
      notifications.toasts.addInfo({
        title: i18n.translate('xpack.nightshift.knowledge.sources.scanning', {
          defaultMessage: 'Scanning {source}…',
          values: { source: name },
        }),
      });
    },
    [notifications.toasts, start]
  );

  const isScanning = useCallback(
    (source: ConnectedSource) =>
      runningKeys.has(`${source.scanSource}|${source.connectorId}`) ||
      (isStarting && startingId === source.key),
    [runningKeys, isStarting, startingId]
  );

  return { sources, isLoading, runningIds, isScanning, rescan };
};
