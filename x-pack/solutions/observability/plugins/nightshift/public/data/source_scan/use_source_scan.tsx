/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { i18n } from '@kbn/i18n';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@kbn/react-query';
import type { ScanSource, SourceScanStatus } from '@kbn/nightshift-investigations-plugin/common';
import { getFormattedError } from '../../common/errors';
import { useKibana } from '../../hooks/use_kibana';
import { SCANS_KEY } from './use_scans';

/** How often a running scan is asked how far it got. */
export const SCAN_POLL_MS = 2000;

export const scanKey = (source: ScanSource) => ['nightshift.sourceScan', source] as const;

const START_SCAN_MUTATION_KEY = ['nightshift.startSourceScan'] as const;

const useClient = () => useKibana().services.nightshiftInvestigations?.investigationsClient;

/** The latest scan of a source. Polls while it runs and stops once it is done or failed. */
export const useSourceScanStatus = (source: ScanSource | undefined) => {
  const client = useClient();
  return useQuery({
    queryKey: scanKey(source ?? 'github'),
    enabled: client !== undefined && source !== undefined,
    queryFn: ({ signal }) =>
      client!.fetch('GET /internal/nightshift/sources/{source}/_scan', {
        params: { path: { source: source! } },
        signal: signal ?? null,
      }),
    refetchInterval: (data) => (data?.status?.state === 'running' ? SCAN_POLL_MS : false),
  });
};

/** What `startScan` can be asked to do besides starting. */
export interface StartScanOptions {
  /**
   * Test the connector's credentials first (one small read). A source that rejects them gets no
   * scan: `onRejected` is called with a hint instead. Unreachable counts as fine.
   */
  checkFirst?: boolean;
  onRejected?: (hint: string) => void;
  /** Called when the request has settled (accepted, rejected or failed), to release a guard. */
  onSettled?: () => void;
}

type StartScanOutcome = { rejected: string } | { started: boolean; status: SourceScanStatus };

/**
 * Starts the first scan of a source in the background. Returns at once: the status query takes
 * over (it is seeded with the answer, so the card shows "Scanning…" without waiting for a poll).
 * With `checkFirst`, the credentials are tested before the scan, under the same "starting" state.
 */
export const useStartSourceScan = () => {
  const client = useClient();
  const queryClient = useQueryClient();
  const { notifications } = useKibana().services;
  const mutation = useMutation({
    mutationKey: START_SCAN_MUTATION_KEY,
    mutationFn: async ({
      source,
      connectorId,
      checkFirst,
    }: {
      source: ScanSource;
      connectorId: string;
      checkFirst?: boolean;
    }): Promise<StartScanOutcome> => {
      if (checkFirst) {
        const check = await client!
          .fetch('POST /internal/nightshift/sources/{source}/_check', {
            params: { path: { source }, body: { connector_id: connectorId } },
            signal: null,
          })
          // A check that cannot run is not a reason to block the scan.
          .catch(() => undefined);
        if (check?.result === 'auth_failed') return { rejected: check.hint ?? '' };
      }
      return client!.fetch('POST /internal/nightshift/sources/{source}/_scan', {
        params: { path: { source }, body: { connector_id: connectorId } },
        signal: null,
      });
    },
    onSuccess: (outcome, { source }) => {
      if ('rejected' in outcome) return;
      queryClient.setQueryData(scanKey(source), { status: outcome.status });
      void queryClient.invalidateQueries({ queryKey: SCANS_KEY });
    },
    onError: (error, { source }) => {
      notifications.toasts.addError(getFormattedError(error), {
        title: i18n.translate('xpack.nightshift.sourceScan.startError', {
          defaultMessage: 'Could not start the {source} scan',
          values: { source },
        }),
      });
    },
  });
  const { mutate } = mutation;
  const startScan = useCallback(
    (source: ScanSource, connectorId: string, options: StartScanOptions = {}) => {
      if (!client) return;
      mutate(
        { source, connectorId, checkFirst: options.checkFirst },
        {
          onSuccess: (outcome) => {
            if ('rejected' in outcome) options.onRejected?.(outcome.rejected);
          },
          onSettled: () => options.onSettled?.(),
        }
      );
    },
    [client, mutate]
  );
  return { startScan, isStarting: mutation.isLoading };
};

/**
 * True from the moment a scan of the source is requested until the server answers, whichever
 * component asked. Cards show "Starting scan…" for it, before the first status exists.
 */
export const useIsStartingSourceScan = (source: ScanSource): boolean =>
  useIsMutating({
    predicate: (mutation) =>
      mutation.options.mutationKey?.[0] === START_SCAN_MUTATION_KEY[0] &&
      (mutation.state.variables as { source?: ScanSource } | undefined)?.source === source,
  }) > 0;

/**
 * Status of one source's scan. The finished toast lives in the app shell (scan_toast.tsx), so it
 * fires on any page, once.
 */
export const useSourceScan = (source: ScanSource) => {
  const query = useSourceScanStatus(source);
  const status: SourceScanStatus | undefined = query.data?.status ?? undefined;
  return { status, isLoading: query.isLoading };
};
