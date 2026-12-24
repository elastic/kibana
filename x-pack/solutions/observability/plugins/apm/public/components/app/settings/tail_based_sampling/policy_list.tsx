/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { TailSamplingPolicy } from '@kbn/apm-api-shared';

interface Props {
  policies: TailSamplingPolicy[];
  // When set, the policies can't be changed, and this explains why.
  readOnlyReason?: string;
  // True while a save is in flight. Edits are blocked so none is lost when the save completes.
  isSaving?: boolean;
  onDelete: (index: number) => void;
  onAddCustomPolicy: () => void;
}

export function PolicyList({
  policies,
  readOnlyReason,
  isSaving = false,
  onDelete,
  onAddCustomPolicy,
}: Props) {
  const addButton = (
    <EuiButton
      data-test-subj="apmTailBasedSamplingAddCustomPolicyButton"
      iconType="plusCircle"
      isDisabled={!!readOnlyReason || isSaving}
      onClick={onAddCustomPolicy}
    >
      {i18n.translate('xpack.apm.tailBasedSampling.policyList.addCustomPolicy', {
        defaultMessage: 'Add custom policy',
      })}
    </EuiButton>
  );

  return (
    <>
      <EuiFlexGroup
        direction="column"
        gutterSize="s"
        data-test-subj="apmTailBasedSamplingPolicyList"
      >
        {policies.map((policy, index) => (
          <EuiFlexItem key={`${policy.name}-${index}`}>
            <PolicyRow
              policy={policy}
              readOnlyReason={readOnlyReason}
              isSaving={isSaving}
              onDelete={() => onDelete(index)}
            />
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      {readOnlyReason ? <EuiToolTip content={readOnlyReason}>{addButton}</EuiToolTip> : addButton}
    </>
  );
}

function PolicyRow({
  policy,
  readOnlyReason,
  isSaving,
  onDelete,
}: {
  policy: TailSamplingPolicy;
  readOnlyReason?: string;
  isSaving: boolean;
  onDelete: () => void;
}) {
  const editLabel = i18n.translate('xpack.apm.tailBasedSampling.policyList.edit', {
    defaultMessage: 'Edit {name}',
    values: { name: policy.name },
  });
  const deleteLabel = i18n.translate('xpack.apm.tailBasedSampling.policyList.delete', {
    defaultMessage: 'Delete {name}',
    values: { name: policy.name },
  });

  return (
    <EuiPanel hasBorder paddingSize="m" data-test-subj="apmTailBasedSamplingPolicyRow">
      <EuiFlexGroup alignItems="center" gutterSize="l" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiBadge color="hollow">
            {policy.type === 'drop'
              ? i18n.translate('xpack.apm.tailBasedSampling.policyList.drop', {
                  defaultMessage: 'Drop',
                })
              : i18n.translate('xpack.apm.tailBasedSampling.policyList.keep', {
                  defaultMessage: 'Keep',
                })}
          </EuiBadge>
        </EuiFlexItem>
        <EuiFlexItem grow={1}>
          <EuiText size="s">
            <strong>{policy.name}</strong>
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={2}>
          <EuiText size="s">{describePolicy(policy)}</EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFlexGroup gutterSize="xs" responsive={false}>
            <EuiFlexItem grow={false}>
              {/* TODO: open the policy flyout. */}
              <EuiToolTip
                content={readOnlyReason ?? editLabel}
                disableScreenReaderOutput={!readOnlyReason}
              >
                <EuiButtonIcon
                  data-test-subj="apmTailBasedSamplingEditPolicyButton"
                  iconType="pencil"
                  isDisabled
                  aria-label={editLabel}
                />
              </EuiToolTip>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiToolTip
                content={readOnlyReason ?? deleteLabel}
                disableScreenReaderOutput={!readOnlyReason}
              >
                <EuiButtonIcon
                  data-test-subj="apmTailBasedSamplingDeletePolicyButton"
                  iconType="trash"
                  color="danger"
                  isDisabled={!!readOnlyReason || isSaving}
                  onClick={onDelete}
                  aria-label={deleteLabel}
                />
              </EuiToolTip>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
}

function describePolicy(policy: TailSamplingPolicy): string {
  switch (policy.type) {
    case 'status_code': {
      const codes = (policy.status_code as { status_codes?: string[] } | undefined)?.status_codes;
      return i18n.translate('xpack.apm.tailBasedSampling.policyList.statusCode', {
        defaultMessage: 'Status is {codes}',
        values: { codes: (codes ?? []).join(', ') },
      });
    }
    case 'latency': {
      const latency = policy.latency as
        | { threshold_ms?: number; upper_threshold_ms?: number }
        | undefined;
      const thresholdMs = latency?.threshold_ms;
      const upperThresholdMs = latency?.upper_threshold_ms;
      // Without an upper bound, the collector keeps every trace at or above threshold_ms.
      if (upperThresholdMs) {
        return i18n.translate('xpack.apm.tailBasedSampling.policyList.latencyRange', {
          defaultMessage: 'Duration is between {thresholdMs}ms and {upperThresholdMs}ms',
          values: { thresholdMs, upperThresholdMs },
        });
      }
      return i18n.translate('xpack.apm.tailBasedSampling.policyList.latency', {
        defaultMessage: 'Duration is at least {thresholdMs}ms',
        values: { thresholdMs },
      });
    }
    case 'probabilistic': {
      const percentage = (policy.probabilistic as { sampling_percentage?: number } | undefined)
        ?.sampling_percentage;
      return i18n.translate('xpack.apm.tailBasedSampling.policyList.probabilistic', {
        defaultMessage: 'Random {percentage}% traces',
        values: { percentage },
      });
    }
    default:
      return policy.type;
  }
}
