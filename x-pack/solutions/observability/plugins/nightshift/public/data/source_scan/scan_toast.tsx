/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect } from 'react';
import { EuiButton } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { toMountPoint } from '@kbn/react-kibana-mount';
import type { SourceScanStatus } from '@kbn/nightshift-investigations-plugin/common';
import { useKibana } from '../../hooks/use_kibana';
import { describeFinishedBrief, foundPath, sourceLabel } from './scan_summary';
import { useScans, useStartScan } from './use_scans';

const STORAGE_KEY = 'nightshift.scanToast.notified';

/** Scans seen running by this browser session, and scans already announced. */
const seenRunning = new Set<string>();
const notified = new Set<string>();
/** Pages that show scans their own way (onboarding) and want no toasts while they are open. */
let suppressors = 0;

/** No finished-scan toasts until the returned function is called. */
export const suppressScanToasts = (): (() => void) => {
  suppressors += 1;
  let released = false;
  return () => {
    if (!released) {
      released = true;
      suppressors = Math.max(0, suppressors - 1);
    }
  };
};

/**
 * While the calling component is mounted, finished scans are not toasted, and not later either:
 * they are marked as announced.
 */
export const useSuppressScanToasts = () => useEffect(() => suppressScanToasts(), []);

const readStored = (): string[] => {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
};

const hasNotified = (scanId: string) => notified.has(scanId) || readStored().includes(scanId);

const markNotified = (scanId: string) => {
  notified.add(scanId);
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify([...readStored(), scanId]));
  } catch {
    // In memory is enough when storage is blocked.
  }
};

/** Test helper: forget everything this session has seen. */
export const resetScanToastState = () => {
  seenRunning.clear();
  notified.clear();
  suppressors = 0;
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
};

type Services = ReturnType<typeof useKibana>['services'];

/**
 * The one place a finished scan is announced: "GitHub scan done · 140 services, 23 need an
 * owner" with See what we found (Services, Teams, or Wiki — wherever that scan wrote), or the
 * failure with Retry.
 */
export const showScanFinishedToast = ({
  services,
  status,
  onRetry,
}: {
  services: Services;
  status: SourceScanStatus;
  onRetry: (status: SourceScanStatus) => void;
}) => {
  const { notifications, appParams } = services;
  const label = sourceLabel(status);
  if (status.state === 'done') {
    const brief = describeFinishedBrief(status);
    notifications.toasts.addSuccess({
      title: brief
        ? i18n.translate('xpack.nightshift.scanToast.doneWithCounts', {
            defaultMessage: '{source} scan done · {brief}',
            values: { source: label, brief },
          })
        : i18n.translate('xpack.nightshift.scanToast.done', {
            defaultMessage: '{source} scan done',
            values: { source: label },
          }),
      text: toMountPoint(
        <EuiButton
          size="s"
          onClick={() => appParams?.history.push(foundPath(status))}
          data-test-subj="nightshiftScanToastSeeFound"
        >
          {i18n.translate('xpack.nightshift.scanToast.seeFound', {
            defaultMessage: 'See what we found',
          })}
        </EuiButton>,
        services
      ),
    });
    return;
  }
  if (status.state === 'failed' || status.state === 'interrupted') {
    notifications.toasts.addDanger({
      title: i18n.translate('xpack.nightshift.scanToast.failed', {
        defaultMessage: '{source} scan failed',
        values: { source: label },
      }),
      text: toMountPoint(
        <>
          {status.error ? <p>{status.error}</p> : null}
          <EuiButton
            size="s"
            onClick={() => onRetry(status)}
            data-test-subj="nightshiftScanToastRetry"
          >
            {i18n.translate('xpack.nightshift.scanToast.retry', { defaultMessage: 'Retry' })}
          </EuiButton>
        </>,
        services
      ),
    });
  }
};

/**
 * Mounted once in the app shell: when a scan this browser session saw running ends, toast it
 * once, whichever Nightshift page is open.
 */
export const useScanFinishedToasts = () => {
  const services = useKibana().services;
  const { connectors } = useScans();
  const { start } = useStartScan();

  useEffect(() => {
    for (const { latest } of connectors) {
      if (latest.state === 'running') {
        seenRunning.add(latest.scan_id);
        continue;
      }
      if (
        latest.state === 'stopped' ||
        !seenRunning.has(latest.scan_id) ||
        hasNotified(latest.scan_id)
      ) {
        continue;
      }
      markNotified(latest.scan_id);
      if (suppressors > 0) {
        // Finished while onboarding showed it: marked as announced, so it is not toasted later.
        continue;
      }
      showScanFinishedToast({
        services,
        status: latest,
        onRetry: (status) => start(status.source, status.connector_id),
      });
    }
  }, [connectors, services, start]);
};
