/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiSpacer, EuiText, EuiTitle } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { RequestFlyoutFailedCalls } from './failed_calls';
import { RequestFlyoutOperations } from './operations';
import { useRequestFlyoutContext } from './request_flyout_context';
import { RequestFlyoutKeyMetrics } from './request_flyout_key_metrics';
import { RequestFlyoutResources } from './resources';
import { RequestFlyoutTransactions } from './transactions';

/**
 * Body shared by the flyout of an edge and the flyout of one resource of a grouped edge: the key
 * metrics, then the operations or transactions and the failed calls, or the resources of a grouped
 * edge. Rendered inside the child provider of its flyout level.
 */
export function RequestFlyoutBody() {
  const { connection } = useRequestFlyoutContext();
  const isGroupedEdge = !!connection.groupedResources?.length;
  const isServiceToService = !!connection.targetServiceName;
  // A grouped edge lists resources from destination metrics, which have no span duration, so a
  // selection cannot narrow that table. The map stays off until it can.
  const allowLatencyMap = !isGroupedEdge;

  return (
    <>
      <RequestFlyoutKeyMetrics allowLatencyMap={allowLatencyMap} />

      <EuiSpacer size="m" />

      {isGroupedEdge ? (
        // The operations and failed calls of a grouped edge live in the flyout of each resource.
        <RequestFlyoutResources />
      ) : (
        <>
          <EuiTitle size="xs">
            <h3
              data-test-subj={
                isServiceToService
                  ? 'requestFlyoutTransactionsTitle'
                  : 'requestFlyoutOperationsTitle'
              }
            >
              {isServiceToService
                ? i18n.translate('xpack.apm.requestFlyout.transactionsTitle', {
                    defaultMessage: 'Transactions',
                  })
                : i18n.translate('xpack.apm.requestFlyout.operationsTitle', {
                    defaultMessage: 'Operations',
                  })}
            </h3>
          </EuiTitle>
          <EuiText size="xs" color="subdued">
            {isServiceToService
              ? i18n.translate('xpack.apm.requestFlyout.transactionsCaption', {
                  defaultMessage: '{source} transactions that call {target}',
                  values: { source: connection.sourceLabel, target: connection.targetLabel },
                })
              : i18n.translate('xpack.apm.requestFlyout.operationsCaption', {
                  defaultMessage: 'What {source} calls on {target}',
                  values: { source: connection.sourceLabel, target: connection.targetLabel },
                })}
          </EuiText>
          <EuiSpacer size="s" />

          {isServiceToService ? <RequestFlyoutTransactions /> : <RequestFlyoutOperations />}

          <EuiSpacer size="l" />

          <RequestFlyoutFailedCalls />
        </>
      )}
    </>
  );
}
