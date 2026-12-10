/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiLink,
  EuiLoadingSpinner,
  EuiPopover,
  EuiPopoverTitle,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { ConnectorScans } from '@kbn/nightshift-investigations-plugin/common';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { useKibana } from '../hooks/use_kibana';
import { countsSummary, describeRunning, sourceLabel } from '../data/source_scan/scan_summary';
import { useScans, useStartScan, useStopScan } from '../data/source_scan/use_scans';

const DISMISSED_KEY = 'nightshift.scanIndicator.dismissed';

const readDismissed = (): Set<string> => {
  try {
    const raw = localStorage.getItem(DISMISSED_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
};

const writeDismissed = (ids: Set<string>) => {
  try {
    localStorage.setItem(DISMISSED_KEY, JSON.stringify([...ids]));
  } catch {
    // Private mode / quota — dismiss still works for this session via React state.
  }
};

const stateText = (entry: ConnectorScans): string => {
  const { latest } = entry;
  switch (latest.state) {
    case 'running':
      return describeRunning(latest);
    case 'done':
      return (
        countsSummary(latest) ||
        i18n.translate('xpack.nightshift.scanIndicator.doneNothing', { defaultMessage: 'Done' })
      );
    case 'failed':
      return i18n.translate('xpack.nightshift.scanIndicator.failed', {
        defaultMessage: 'Failed',
      });
    case 'interrupted':
      return i18n.translate('xpack.nightshift.scanIndicator.interrupted', {
        defaultMessage: 'Interrupted',
      });
    default:
      return i18n.translate('xpack.nightshift.scanIndicator.stopped', {
        defaultMessage: 'Stopped',
      });
  }
};

const nameOf = (entry: ConnectorScans) => entry.connector_name ?? sourceLabel(entry.source);

const isRunning = (entry: ConnectorScans) => entry.latest.state === 'running';

/**
 * A small header indicator: a spinner while a scan runs, and nothing otherwise (a failed scan is
 * shown, with Retry, on its connector card and in Settings). It opens a list of each connector's latest scan.
 */
export function ScanIndicator(): React.ReactElement | null {
  const { application } = useKibana().services;
  const { connectors, anyRunning } = useScans();
  const { stop } = useStopScan();
  const { start } = useStartScan();
  const [isOpen, setIsOpen] = useState(false);
  const [dismissed, setDismissed] = useState<Set<string>>(readDismissed);

  const dismiss = useCallback((connectorId: string) => {
    setDismissed((prev) => {
      const next = new Set(prev);
      next.add(connectorId);
      writeDismissed(next);
      return next;
    });
  }, []);

  // A connector that starts scanning again leaves the dismissed set so its row comes back.
  const visible = useMemo(
    () =>
      connectors.filter(
        (entry) => isRunning(entry) || !dismissed.has(entry.connector_id)
      ),
    [connectors, dismissed]
  );

  if (!anyRunning) return null;

  const running = connectors.filter(isRunning);
  const label = i18n.translate('xpack.nightshift.scanIndicator.running', {
    defaultMessage: '{count, plural, one {# scan running} other {# scans running}}',
    values: { count: Math.max(running.length, 1) },
  });
  const tooltip = running.length
    ? running.map((entry) => `${nameOf(entry)}: ${stateText(entry)}`).join('\n')
    : label;

  return (
    <EuiPopover
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      anchorPosition="downRight"
      panelPaddingSize="s"
      aria-label={label}
      button={
        <EuiToolTip content={<span style={{ whiteSpace: 'pre-line' }}>{tooltip}</span>}>
          <EuiButtonEmpty
            size="xs"
            color="text"
            onClick={() => setIsOpen((open) => !open)}
            data-test-subj="nightshiftScanIndicator"
          >
            <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiLoadingSpinner size="s" />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>{label}</EuiFlexItem>
            </EuiFlexGroup>
          </EuiButtonEmpty>
        </EuiToolTip>
      }
    >
      <EuiPopoverTitle>
        {i18n.translate('xpack.nightshift.scanIndicator.title', { defaultMessage: 'Scans' })}
      </EuiPopoverTitle>
      <div style={{ width: 320 }} data-test-subj="nightshiftScanIndicatorPopover">
        {visible.map((entry, index) => (
          <React.Fragment key={entry.connector_id}>
            {index > 0 ? <EuiHorizontalRule margin="xs" /> : null}
            <EuiFlexGroup
              gutterSize="s"
              alignItems="center"
              responsive={false}
              data-test-subj={`nightshiftScanIndicatorRow-${entry.connector_id}`}
            >
              <EuiFlexItem>
                <EuiText size="s">
                  <strong>{nameOf(entry)}</strong>
                </EuiText>
                <EuiText size="xs" color="subdued">
                  {stateText(entry)}
                </EuiText>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                {entry.latest.state === 'running' ? (
                  <EuiButtonEmpty
                    size="xs"
                    iconType="stop"
                    onClick={() => stop(entry.latest)}
                    data-test-subj={`nightshiftScanIndicatorStop-${entry.connector_id}`}
                  >
                    {i18n.translate('xpack.nightshift.scanIndicator.stop', {
                      defaultMessage: 'Stop',
                    })}
                  </EuiButtonEmpty>
                ) : entry.latest.state === 'failed' || entry.latest.state === 'interrupted' ? (
                  <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
                    <EuiFlexItem grow={false}>
                      <EuiButtonEmpty
                        size="xs"
                        iconType="refresh"
                        onClick={() => start(entry.source, entry.connector_id)}
                        data-test-subj={`nightshiftScanIndicatorRetry-${entry.connector_id}`}
                      >
                        {i18n.translate('xpack.nightshift.scanIndicator.retry', {
                          defaultMessage: 'Retry',
                        })}
                      </EuiButtonEmpty>
                    </EuiFlexItem>
                    <EuiFlexItem grow={false}>
                      <EuiToolTip
                        content={i18n.translate('xpack.nightshift.scanIndicator.dismiss', {
                          defaultMessage: 'Dismiss',
                        })}
                      >
                        <EuiButtonIcon
                          size="xs"
                          iconType="cross"
                          color="text"
                          aria-label={i18n.translate('xpack.nightshift.scanIndicator.dismiss', {
                            defaultMessage: 'Dismiss',
                          })}
                          onClick={() => dismiss(entry.connector_id)}
                          data-test-subj={`nightshiftScanIndicatorDismiss-${entry.connector_id}`}
                        />
                      </EuiToolTip>
                    </EuiFlexItem>
                  </EuiFlexGroup>
                ) : (
                  <EuiToolTip
                    content={i18n.translate('xpack.nightshift.scanIndicator.dismiss', {
                      defaultMessage: 'Dismiss',
                    })}
                  >
                    <EuiButtonIcon
                      size="xs"
                      iconType="cross"
                      color="text"
                      aria-label={i18n.translate('xpack.nightshift.scanIndicator.dismiss', {
                        defaultMessage: 'Dismiss',
                      })}
                      onClick={() => dismiss(entry.connector_id)}
                      data-test-subj={`nightshiftScanIndicatorDismiss-${entry.connector_id}`}
                    />
                  </EuiToolTip>
                )}
              </EuiFlexItem>
            </EuiFlexGroup>
          </React.Fragment>
        ))}
        <EuiHorizontalRule margin="s" />
        <EuiText size="xs">
          <EuiLink
            href={application.getUrlForApp(NIGHTSHIFT_APP_ID, { path: '/settings' })}
            data-test-subj="nightshiftScanIndicatorSettings"
          >
            {i18n.translate('xpack.nightshift.scanIndicator.openSettings', {
              defaultMessage: 'Open Settings › Connectors',
            })}
          </EuiLink>
        </EuiText>
      </div>
    </EuiPopover>
  );
}
