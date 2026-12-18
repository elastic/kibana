/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiFlexGroup, EuiFlexItem, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { TailSamplingResponse } from '@kbn/apm-api-shared';
import { asAbsoluteDateTime } from '../../../../../common/utils/formatters';

/** The badge next to the page title. */
export function StatusBadge({ enabled, editing }: { enabled: boolean; editing: boolean }) {
  if (editing) {
    return (
      <EuiBadge color="primary" data-test-subj="apmTailBasedSamplingStatusEditing">
        {i18n.translate('xpack.apm.tailBasedSampling.status.editing', {
          defaultMessage: 'Editing - Unsaved changes',
        })}
      </EuiBadge>
    );
  }
  return enabled ? (
    <EuiBadge color="success" data-test-subj="apmTailBasedSamplingStatusOn">
      {i18n.translate('xpack.apm.tailBasedSampling.status.on', {
        defaultMessage: 'On',
      })}
    </EuiBadge>
  ) : (
    <EuiBadge color="default" data-test-subj="apmTailBasedSamplingStatusOff">
      {i18n.translate('xpack.apm.tailBasedSampling.status.off', {
        defaultMessage: 'Off - all traces kept',
      })}
    </EuiBadge>
  );
}

/** Whether the saved config was applied, and who saved it when. */
export function SavedStatus({ data }: { data: TailSamplingResponse }) {
  return (
    <EuiFlexGroup
      alignItems="center"
      gutterSize="s"
      responsive={false}
      data-test-subj="apmTailBasedSamplingSavedStatus"
    >
      <EuiFlexItem grow={false}>
        <PolicyStateBadge policyState={data.policyState} />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiText size="xs" color="subdued">
          <LastSaved updatedBy={data.updatedBy} updatedAt={data.updatedAt} />
        </EuiText>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}

function PolicyStateBadge({ policyState }: { policyState: TailSamplingResponse['policyState'] }) {
  if (policyState === 'synced') {
    return (
      <EuiBadge color="hollow">
        {i18n.translate('xpack.apm.tailBasedSampling.summary.synced', {
          defaultMessage: 'Applied',
        })}
      </EuiBadge>
    );
  }
  if (policyState === 'failed') {
    return (
      <EuiBadge color="danger">
        {i18n.translate('xpack.apm.tailBasedSampling.summary.failed', {
          defaultMessage: 'Failed to apply',
        })}
      </EuiBadge>
    );
  }
  // 'pending', or a state this Kibana doesn't know yet.
  return (
    <EuiBadge color="warning">
      {i18n.translate('xpack.apm.tailBasedSampling.summary.pending', {
        defaultMessage: 'Applying',
      })}
    </EuiBadge>
  );
}

function LastSaved({ updatedBy, updatedAt }: { updatedBy?: string; updatedAt?: string }) {
  if (!updatedAt) {
    return null;
  }
  return (
    <>
      {updatedBy
        ? i18n.translate('xpack.apm.tailBasedSampling.summary.lastSavedByOn', {
            defaultMessage: 'Last saved {date} by {user}',
            values: { date: asAbsoluteDateTime(updatedAt), user: updatedBy },
          })
        : i18n.translate('xpack.apm.tailBasedSampling.summary.lastSavedOn', {
            defaultMessage: 'Last saved {date}',
            values: { date: asAbsoluteDateTime(updatedAt) },
          })}
    </>
  );
}
