/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiLoadingSpinner, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useIsStartingSourceScan, useSourceScan } from '../../../data/source_scan/use_source_scan';
import type { ImportSource } from './http_presets';
import { SourceScanStatusLine } from './source_scan_status';

/**
 * The scan line of a source's card. The scan starts by itself when the connector is created and
 * there is no button here: running it again is in Settings › Connectors. Until the first status
 * arrives it says "Starting scan…", so a new connection visibly starts working.
 */
export function ConnectorScanLine({
  importer,
  typeId,
}: {
  importer: ImportSource;
  /** The card's type id, for test subjects. */
  typeId: string;
}): React.ReactElement | null {
  const { status } = useSourceScan(importer);
  const isStarting = useIsStartingSourceScan(importer);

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
  return status ? <SourceScanStatusLine status={status} testSubjectPrefix={typeId} /> : null;
}
