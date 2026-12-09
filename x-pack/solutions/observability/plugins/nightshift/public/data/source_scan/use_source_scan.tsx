/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useRef } from 'react';
import { EuiButton } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { toMountPoint } from '@kbn/react-kibana-mount';
import { useMutation, useQuery, useQueryClient } from '@kbn/react-query';
import type { ScanSource, SourceScanStatus } from '@kbn/nightshift-investigations-plugin/common';
import { getFormattedError } from '../../common/errors';
import { useKibana } from '../../hooks/use_kibana';
import { describeDone, reviewPath } from './scan_summary';

/** How often a running scan is asked how far it got. */
export const SCAN_POLL_MS = 2000;

export const scanKey = (source: ScanSource) => ['nightshift.sourceScan', source] as const;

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

/**
 * Starts the first scan of a source in the background. Returns at once: the status query takes
 * over (it is seeded with the answer, so the card shows "Scanning…" without waiting for a poll).
 */
export const useStartSourceScan = () => {
  const client = useClient();
  const queryClient = useQueryClient();
  const { notifications } = useKibana().services;
  const mutation = useMutation({
    mutationFn: ({ source, connectorId }: { source: ScanSource; connectorId: string }) =>
      client!.fetch('POST /internal/nightshift/sources/{source}/_scan', {
        params: { path: { source }, body: { connector_id: connectorId } },
        signal: null,
      }),
    onSuccess: ({ status }, { source }) => {
      queryClient.setQueryData(scanKey(source), { status });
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
    (source: ScanSource, connectorId: string) => {
      if (client) mutate({ source, connectorId });
    },
    [client, mutate]
  );
  return { startScan, isStarting: mutation.isLoading };
};

/**
 * Status of one source's scan, and a toast with a Review action when a scan this page watched
 * finishes. A scan that was already finished when the page opened does not toast again.
 */
export const useSourceScan = (source: ScanSource) => {
  const services = useKibana().services;
  const { notifications, appParams } = services;
  const query = useSourceScanStatus(source);
  const status: SourceScanStatus | undefined = query.data?.status ?? undefined;
  const watchedRunning = useRef<string | undefined>();

  useEffect(() => {
    if (!status) return;
    if (status.state === 'running') {
      watchedRunning.current = status.scan_id;
      return;
    }
    if (watchedRunning.current !== status.scan_id) return;
    watchedRunning.current = undefined;
    if (status.state === 'failed') {
      notifications.toasts.addDanger({
        title: i18n.translate('xpack.nightshift.sourceScan.failedToast', {
          defaultMessage: 'The {source} scan failed',
          values: { source },
        }),
        text: status.error,
      });
      return;
    }
    notifications.toasts.addSuccess({
      title: i18n.translate('xpack.nightshift.sourceScan.doneToast', {
        defaultMessage: '{source} scan finished',
        values: { source },
      }),
      text: toMountPoint(
        <>
          <p>{describeDone(status)}</p>
          <EuiButton
            size="s"
            onClick={() => appParams?.history.push(reviewPath(status))}
            data-test-subj="nightshiftScanToastReview"
          >
            {i18n.translate('xpack.nightshift.sourceScan.review', {
              defaultMessage: 'Review suggestions',
            })}
          </EuiButton>
        </>,
        services
      ),
    });
  }, [status, source, notifications.toasts, appParams, services]);

  return { status, isLoading: query.isLoading };
};
