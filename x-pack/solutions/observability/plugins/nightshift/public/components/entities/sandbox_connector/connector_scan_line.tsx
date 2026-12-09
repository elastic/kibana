/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiLoadingSpinner, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  useIsStartingSourceScan,
  useSourceScan,
  useStartSourceScan,
} from '../../../data/source_scan/use_source_scan';
import type { ImportSource } from './http_presets';
import { SourceScanStatusLine } from './source_scan_status';

/**
 * The scan line of a source's card. The scan starts by itself when the connector is created (or
 * its credentials are fixed) and a healthy card has no button: running it again is in Settings ›
 * Connectors. A failed or interrupted scan offers Retry, and a rejected key also offers Edit
 * connector. Until the first status arrives it says "Starting scan…".
 */
export function ConnectorScanLine({
  importer,
  typeId,
  connectors = [],
  onEditConnector,
  hideLinks,
}: {
  importer: ImportSource;
  /** The card's type id, for test subjects. */
  typeId: string;
  /** The card's connectors: the one the latest scan belongs to is the one to retry or edit. */
  connectors?: Array<{ id: string; name: string }>;
  onEditConnector?: (connector: { id: string; name: string }) => void;
  hideLinks?: boolean;
}): React.ReactElement | null {
  const { status } = useSourceScan(importer);
  const isStarting = useIsStartingSourceScan(importer);
  const { startScan } = useStartSourceScan();
  const scanned = status && connectors.find(({ id }) => id === status.connector_id);

  if (isStarting) {
    return (
      <EuiFlexGroup
        gutterSize="s"
        alignItems="center"
        responsive={false}
        data-test-subj={`${typeId}-scanStarting`}
      >
        <EuiFlexItem grow={false}>
          <EuiLoadingSpinner size="s" />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued" role="status">
            {i18n.translate('xpack.nightshift.connectorScanLine.starting', {
              defaultMessage: 'Starting scan…',
            })}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    );
  }
  if (!status) return null;
  return (
    <SourceScanStatusLine
      status={status}
      testSubjectPrefix={typeId}
      hideLinks={hideLinks}
      onRetry={() => startScan(importer, status.connector_id)}
      onEditConnector={scanned && onEditConnector ? () => onEditConnector(scanned) : undefined}
    />
  );
}
