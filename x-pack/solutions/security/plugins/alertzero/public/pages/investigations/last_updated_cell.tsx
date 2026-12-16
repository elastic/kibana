/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiToolTip, useEuiTheme } from '@elastic/eui';
import { FormattedRelative } from '@kbn/i18n-react';
import { InvestigatingBadge } from './investigating_badge';
import type { InvestigationRow } from './to_investigation_row';
import { TABLE } from './translations';

export interface LastUpdatedCellProps {
  row: Pick<InvestigationRow, 'id' | 'updatedAt' | 'runStatus' | 'isAwaitingFirstResult'>;
}

/**
 * When the investigation last changed and, after a middle dot, what its run is doing or how it
 * ended: Investigating, Incomplete or Failed.
 */
export const LastUpdatedCell: React.FC<LastUpdatedCellProps> = ({
  row: { id, updatedAt, runStatus, isAwaitingFirstResult },
}) => {
  const { euiTheme } = useEuiTheme();
  const runStatusTestSubj = `alertzeroInvestigationRunStatus-${id}`;
  // Until the worker has a first result, the update time only says when it last ran a step.
  const showsTime = !(runStatus === 'investigating' && isAwaitingFirstResult);

  const label =
    runStatus === 'investigating' ? (
      <InvestigatingBadge data-test-subj={runStatusTestSubj} />
    ) : runStatus === 'failed' ? (
      <span css={{ color: euiTheme.colors.textDanger }} data-test-subj={runStatusTestSubj}>
        {TABLE.runFailed}
      </span>
    ) : runStatus === 'incomplete' ? (
      <span css={{ color: euiTheme.colors.textWarning }} data-test-subj={runStatusTestSubj}>
        {TABLE.runIncomplete}
      </span>
    ) : null;

  return (
    <EuiFlexGroup
      gutterSize="xs"
      alignItems="center"
      responsive={false}
      wrap={false}
      data-test-subj={`alertzeroInvestigationUpdated-${id}`}
    >
      {showsTime && (
        <EuiFlexItem grow={false}>
          <EuiToolTip content={new Date(updatedAt).toLocaleString()}>
            <span tabIndex={0}>
              <FormattedRelative value={new Date(updatedAt)} />
            </span>
          </EuiToolTip>
        </EuiFlexItem>
      )}
      {showsTime && label && (
        <EuiFlexItem grow={false} aria-hidden="true" css={{ color: euiTheme.colors.textSubdued }}>
          ·
        </EuiFlexItem>
      )}
      {label && <EuiFlexItem grow={false}>{label}</EuiFlexItem>}
    </EuiFlexGroup>
  );
};
