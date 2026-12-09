/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback } from 'react';
import { EuiButton } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { toMountPoint } from '@kbn/react-kibana-mount';
import type { ScanSource } from '@kbn/nightshift-investigations-plugin/common';
import { useKibana } from '../../../hooks/use_kibana';
import { useStartSourceScan } from '../../../data/source_scan/use_source_scan';
import { sourceLabel } from '../../../data/source_scan/scan_summary';
import type { ConnectorRef } from '../../../data/sandbox_connectors/use_agent_connectors';
import { useEditConnector } from './use_edit_connector';

/**
 * What a create form calls once the connector exists: test its credentials, then start the first
 * scan. A source that rejects them gets no scan: a toast says what to check and opens the
 * connector's edit form (saving a fixed key starts the scan). `editFlyout` must be rendered.
 */
export function useCheckAndScan(): {
  checkAndScan: (source: ScanSource, connector: ConnectorRef) => void;
  editFlyout: React.ReactElement | null;
} {
  const services = useKibana().services;
  const { startScan } = useStartSourceScan();
  const { openEdit, editFlyout } = useEditConnector();
  const { notifications } = services;

  const checkAndScan = useCallback(
    (source: ScanSource, connector: ConnectorRef) => {
      startScan(source, connector.id, {
        checkFirst: true,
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
