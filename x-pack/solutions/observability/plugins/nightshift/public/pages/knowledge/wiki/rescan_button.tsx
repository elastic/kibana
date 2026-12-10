/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonIcon, EuiLoadingSpinner, EuiToolTip } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

/** "Rescan" on a row of the Source filter: a spinner in its place while that source scans. */
export const RescanButton = ({
  name,
  isScanning,
  onRescan,
}: {
  name: string;
  isScanning: boolean;
  onRescan: () => void;
}) => {
  const label = isScanning
    ? i18n.translate('xpack.nightshift.knowledge.sources.scanningLabel', {
        defaultMessage: 'Scanning {source}',
        values: { source: name },
      })
    : i18n.translate('xpack.nightshift.knowledge.sources.rescan', {
        defaultMessage: 'Rescan {source}',
        values: { source: name },
      });
  return isScanning ? (
    <span
      role="status"
      aria-label={label}
      data-test-subj="nightshiftWikiSourceScanning"
      css={{ display: 'inline-flex' }}
    >
      <EuiLoadingSpinner size="s" />
    </span>
  ) : (
    <EuiToolTip content={label} disableScreenReaderOutput>
      <EuiButtonIcon
        iconType="refresh"
        size="xs"
        color="text"
        aria-label={label}
        onClick={(event: React.MouseEvent) => {
          // The row is a checkbox; rescanning must not tick it.
          event.stopPropagation();
          event.preventDefault();
          onRescan();
        }}
        data-test-subj="nightshiftWikiSourceRescan"
      />
    </EuiToolTip>
  );
};
