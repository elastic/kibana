/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useRef } from 'react';
import type { SourceScanStatus } from '@kbn/nightshift-investigations-plugin/common';
import { useKibana } from '../../../hooks/use_kibana';
import { useScans } from '../../../data/source_scan/use_scans';
import { useSessionScanIds } from '../../../components/entities/sandbox_connector/use_scan_feed';

/** Long enough for React's dev-only mount, unmount, mount cycle to remount before anything stops. */
export const STOP_ON_LEAVE_DELAY_MS = 300;

/**
 * Leaving "Connect other sources" (another step, another page, a closed tab) stops the scans of
 * this visit that still run, so nothing burns tokens or queues jobs for nobody. Only the scans in
 * the session ids: ones started from Settings or a card outside onboarding are not. Best effort:
 * a failed stop is ignored. A remount right after an unmount (strict mode) stops nothing.
 */
export const useStopSessionScansOnLeave = (): void => {
  const client = useKibana().services.nightshiftInvestigations?.investigationsClient;
  const sessionIds = useSessionScanIds();
  const { connectors } = useScans();
  // Read at the moment of leaving, not when the effect was set up.
  const latest = useRef({ client, sessionIds, connectors });
  latest.current = { client, sessionIds, connectors };
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    const stopRunning = () => {
      const { client: api, sessionIds: ids, connectors: all } = latest.current;
      if (!api) return;
      const running: SourceScanStatus[] = all
        .map(({ latest: scan }) => scan)
        .filter((scan) => scan.state === 'running' && ids.includes(scan.scan_id));
      for (const scan of running) {
        try {
          void Promise.resolve(
            api.fetch('POST /internal/nightshift/sources/{source}/_scan/{scan_id}/_stop', {
              params: { path: { source: scan.source, scan_id: scan.scan_id } },
              signal: null,
            })
          ).catch(() => undefined);
        } catch {
          // Best effort.
        }
      }
    };
    // The Kibana http client cannot send keepalive or beacon requests, so on a closed tab the
    // request is only sent and may be cancelled by the browser; the server stops an unread scan
    // by itself after a few minutes.
    window.addEventListener('pagehide', stopRunning);
    return () => {
      window.removeEventListener('pagehide', stopRunning);
      mounted.current = false;
      setTimeout(() => {
        if (!mounted.current) stopRunning();
      }, STOP_ON_LEAVE_DELAY_MS);
    };
  }, []);
};
