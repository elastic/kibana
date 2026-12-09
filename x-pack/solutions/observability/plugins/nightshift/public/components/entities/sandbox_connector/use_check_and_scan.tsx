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
import type { ScanSource } from '@kbn/nightshift-investigations-plugin/common';
import { useKibana } from '../../../hooks/use_kibana';
import {
  useIsStartingSourceScan,
  useSourceScanStatus,
  useStartSourceScan,
  type StartScanOptions,
} from '../../../data/source_scan/use_source_scan';
import {
  CHECK_IN_DEBOUNCE_MS,
  shouldStartOnCheckIn,
} from '../../../data/source_scan/should_start_on_check_in';
import { sourceLabel } from '../../../data/source_scan/scan_summary';
import type { ConnectorRef } from '../../../data/sandbox_connectors/use_agent_connectors';
import { useEditConnector } from './use_edit_connector';

/**
 * What a create form calls once the connector exists: test its credentials, then start the first
 * scan. A source that rejects them gets no scan: a toast says what to check and opens the
 * connector's edit form (saving a fixed key starts the scan). `editFlyout` must be rendered.
 */
export function useCheckAndScan(): {
  checkAndScan: (
    source: ScanSource,
    connector: ConnectorRef,
    options?: Pick<StartScanOptions, 'onSettled'>
  ) => void;
  editFlyout: React.ReactElement | null;
} {
  const services = useKibana().services;
  const { startScan } = useStartSourceScan();
  const { openEdit, editFlyout } = useEditConnector();
  const { notifications } = services;

  const checkAndScan = useCallback(
    (
      source: ScanSource,
      connector: ConnectorRef,
      options: Pick<StartScanOptions, 'onSettled'> = {}
    ) => {
      startScan(source, connector.id, {
        checkFirst: true,
        onSettled: options.onSettled,
        onRejected: (hint) => {
          notifications.toasts.addDanger({
            title: i18n.translate('xpack.nightshift.sourceCheck.rejectedTitle', {
              defaultMessage: '{source} did not accept the credentials',
              values: { source: sourceLabel(source) },
            }),
            text: toMountPoint(
              <>
                <p>{hint}</p>
                <EuiButton
                  size="s"
                  onClick={() => void openEdit(connector)}
                  data-test-subj="nightshiftSourceCheckEdit"
                >
                  {i18n.translate('xpack.nightshift.sourceCheck.editConnector', {
                    defaultMessage: 'Edit connector',
                  })}
                </EuiButton>
              </>,
              services
            ),
          });
        },
      });
    },
    [notifications.toasts, openEdit, services, startScan]
  );

  return { checkAndScan, editFlyout };
}

/**
 * Checking an existing connector in for the agent starts its scan, without a button, and never
 * the same job twice: the start waits CHECK_IN_DEBOUNCE_MS after the last check (unchecking in
 * that time cancels it), at most one start per connector is in flight, and a scan that is running
 * or finished well recently is left to show its status. Unchecking never starts or stops anything.
 */
export function useCheckInScan({
  source,
  checkAndScan,
}: {
  source: ScanSource | undefined;
  checkAndScan: ReturnType<typeof useCheckAndScan>['checkAndScan'];
}): {
  onCheckedIn: (connector: ConnectorRef) => void;
  onUncheckedOut: (connector: ConnectorRef) => void;
} {
  const query = useSourceScanStatus(source);
  const isStarting = useIsStartingSourceScan(source ?? 'github') && source !== undefined;
  // Read at the moment the debounce ends, not when the box was ticked.
  const latestRef = useRef({ scan: query.data?.status, isStarting });
  latestRef.current = { scan: query.data?.status, isStarting };
  const inFlight = useRef(new Set<string>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const pending = timers.current;
    return () => {
      pending.forEach(clearTimeout);
      pending.clear();
    };
  }, []);

  const cancel = useCallback((connectorId: string) => {
    const timer = timers.current.get(connectorId);
    if (timer !== undefined) clearTimeout(timer);
    timers.current.delete(connectorId);
  }, []);

  const onCheckedIn = useCallback(
    (connector: ConnectorRef) => {
      if (!source) return;
      cancel(connector.id);
      timers.current.set(
        connector.id,
        setTimeout(() => {
          timers.current.delete(connector.id);
          const { scan, isStarting: starting } = latestRef.current;
          const { start } = shouldStartOnCheckIn({
            latestScan: scan,
            connectorId: connector.id,
            now: Date.now(),
            inFlight: starting || inFlight.current.has(connector.id),
          });
          if (!start) return;
          inFlight.current.add(connector.id);
          checkAndScan(source, connector, {
            onSettled: () => inFlight.current.delete(connector.id),
          });
        }, CHECK_IN_DEBOUNCE_MS)
      );
    },
    [cancel, checkAndScan, source]
  );

  const onUncheckedOut = useCallback((connector: ConnectorRef) => cancel(connector.id), [cancel]);

  return { onCheckedIn, onUncheckedOut };
}
