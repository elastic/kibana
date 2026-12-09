/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButton, EuiFlexItem } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { SandboxConnector } from '@kbn/nightshift-investigations-plugin/common';
import { useSourceScan, useStartSourceScan } from '../../../data/source_scan/use_source_scan';
import type { ImportSource } from './http_presets';
import { SourceScanStatusLine } from './source_scan_status';

/**
 * A flex item for a row of card actions. It runs the source's scan again with one of the card's
 * connectors (the one the agent uses, else the first), and shows how the last scan went. The scan
 * itself runs in the background on the server and starts by itself when the connector is created;
 * this is only for running it again.
 */
export function ImportSyncButton({
  importer,
  typeId,
  service,
  connectors,
  assignedIds,
}: {
  importer: ImportSource;
  /** The card's type id, for test subjects. */
  typeId: string;
  /** The card's title, e.g. "PagerDuty". */
  service: string;
  connectors: SandboxConnector[];
  assignedIds: readonly string[];
}): React.ReactElement | null {
  const { startScan, isStarting } = useStartSourceScan();
  const { status } = useSourceScan(importer);
  // The one the agent uses when there are several.
  const connector = connectors.find(({ id }) => assignedIds.includes(id)) ?? connectors[0];
  if (!connector) return null;

  const isRunning = status?.state === 'running';
  return (
    <>
      <EuiFlexItem grow={false}>
        <EuiButton
          size="s"
          color="text"
          iconType="refresh"
          isLoading={isStarting || isRunning}
          isDisabled={isRunning}
          onClick={() => startScan(importer, connector.id)}
          aria-label={i18n.translate('xpack.nightshift.httpPresetSync.ariaLabel', {
            defaultMessage: 'Sync {service} now',
            values: { service },
          })}
          data-test-subj={`${typeId}-sync`}
        >
          {i18n.translate('xpack.nightshift.httpPresetSync.button', {
            defaultMessage: 'Sync now',
          })}
        </EuiButton>
      </EuiFlexItem>
      {status && (
        <EuiFlexItem css={{ flexBasis: '100%' }}>
          <SourceScanStatusLine status={status} testSubjectPrefix={typeId} />
        </EuiFlexItem>
      )}
    </>
  );
}
