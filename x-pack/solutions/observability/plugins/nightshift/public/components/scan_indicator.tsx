/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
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

/**
 * A small header indicator: a spinner while a scan runs, a warning when one needs attention, and
 * nothing when idle. It opens a list of each connector's latest scan.
 */
export function ScanIndicator(): React.ReactElement | null {
  const { application } = useKibana().services;
  const { connectors, anyRunning, anyFailedRecently } = useScans();
  const { stop } = useStopScan();
  const { start } = useStartScan();
  const [isOpen, setIsOpen] = useState(false);

  if (!anyRunning && !anyFailedRecently) return null;

  const running = connectors.filter(({ latest }) => latest.state === 'running');
  const label = anyRunning
    ? i18n.translate('xpack.nightshift.scanIndicator.running', {
        defaultMessage: '{count, plural, one {# scan running} other {# scans running}}',
        values: { count: Math.max(running.length, 1) },
      })
    : i18n.translate('xpack.nightshift.scanIndicator.attention', {
        defaultMessage: 'A scan needs attention',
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
            color={anyRunning ? 'text' : 'warning'}
            onClick={() => setIsOpen((open) => !open)}
            data-test-subj="nightshiftScanIndicator"
          >
            <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
              <EuiFlexItem grow={false}>
                {anyRunning ? <EuiLoadingSpinner size="s" /> : <EuiIcon type="warning" />}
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
        {connectors.map((entry) => (
          <EuiFlexGroup
            key={entry.connector_id}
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
              ) : null}
            </EuiFlexItem>
          </EuiFlexGroup>
        ))}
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
