/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { i18n } from '@kbn/i18n';
import { useMutation, useQuery, useQueryClient } from '@kbn/react-query';
import type {
  ConnectorScans,
  ListScansResponse,
  ScanSource,
  SourceScanStatus,
} from '@kbn/nightshift-investigations-plugin/common';
import { getFormattedError } from '../../common/errors';
import { useKibana } from '../../hooks/use_kibana';
import { scanKey } from './use_source_scan';

/** How often scans are asked about while one runs, and when none does. */
export const SCANS_POLL_RUNNING_MS = 3000;
export const SCANS_POLL_IDLE_MS = 60 * 1000;

export const SCANS_KEY = ['nightshift.scans'] as const;

export const scansRefetchInterval = (data: ListScansResponse | undefined): number =>
  data?.any_running ? SCANS_POLL_RUNNING_MS : SCANS_POLL_IDLE_MS;

/**
 * Every connector's latest scan. One shared query (Settings, the header and the toast watcher all
 * read it): every 3 seconds while any scan runs, every minute otherwise.
 */
export const useScans = () => {
  const client = useKibana().services.nightshiftInvestigations?.investigationsClient;
  const query = useQuery({
    queryKey: SCANS_KEY,
    enabled: client !== undefined,
    queryFn: ({ signal }) =>
      client!.fetch('GET /internal/nightshift/scans', { signal: signal ?? null }),
    refetchInterval: (data) => scansRefetchInterval(data),
  });
  // A response without a list (an older server) is the same as no scans.
  const connectors: ConnectorScans[] = (query.data?.connectors ?? []).filter(
    (entry) => entry?.latest !== undefined
  );
  return {
    connectors,
    anyRunning: query.data?.any_running === true,
    anyFailedRecently: query.data?.any_failed_recently === true,
    isLoading: query.isLoading,
  };
};

/** Starts (or restarts) the scan of one connector. */
export const useStartScan = () => {
  const client = useKibana().services.nightshiftInvestigations?.investigationsClient;
  const { notifications } = useKibana().services;
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: ({ source, connectorId }: { source: ScanSource; connectorId: string }) =>
      client!.fetch('POST /internal/nightshift/sources/{source}/_scan', {
        params: { path: { source }, body: { connector_id: connectorId } },
        signal: null,
      }),
    onSuccess: ({ status }, { source }) => {
      queryClient.setQueryData(scanKey(source), { status });
      void queryClient.invalidateQueries({ queryKey: SCANS_KEY });
    },
    onError: (error, { source }) => {
      notifications.toasts.addError(getFormattedError(error), {
        title: i18n.translate('xpack.nightshift.scans.startError', {
          defaultMessage: 'Could not start the {source} scan',
          values: { source },
        }),
      });
    },
  });
  const { mutate } = mutation;
  const start = useCallback(
    (source: ScanSource, connectorId: string) => {
      if (client) mutate({ source, connectorId });
    },
    [client, mutate]
  );
  return { start, isStarting: mutation.isLoading };
};

/** Stops a running scan. */
export const useStopScan = () => {
  const client = useKibana().services.nightshiftInvestigations?.investigationsClient;
  const { notifications } = useKibana().services;
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: (status: SourceScanStatus) =>
      client!.fetch('POST /internal/nightshift/sources/{source}/_scan/{scan_id}/_stop', {
        params: { path: { source: status.source, scan_id: status.scan_id } },
        signal: null,
      }),
    onSuccess: (_, status) => {
      void queryClient.invalidateQueries({ queryKey: SCANS_KEY });
      void queryClient.invalidateQueries({ queryKey: scanKey(status.source) });
    },
    onError: (error) => {
      notifications.toasts.addError(getFormattedError(error), {
        title: i18n.translate('xpack.nightshift.scans.stopError', {
          defaultMessage: 'Could not stop the scan',
        }),
      });
    },
  });
  const { mutate } = mutation;
  const stop = useCallback(
    (status: SourceScanStatus) => {
      if (client) mutate(status);
    },
    [client, mutate]
  );
  return { stop, isStopping: mutation.isLoading };
};
