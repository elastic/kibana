/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiText } from '@elastic/eui';
import type { LiveStateSlotRenderProps } from '@kbn/agentic-investigations-common';
import { useInvestigation } from '../../../../investigations/hooks/use_investigation';
import { GradientLabel } from '../gradient_label';
import { InvestigatingTypingDots } from '../investigating_typing_dots';
import { getInvestigationFailure } from '../../../../../common';
import { FAILED_LABEL, INCOMPLETE_LABEL, RUNNING_LABEL } from '../translations';

/**
 * The flyout header's live state: a running indicator while a worker runs for the investigation.
 * The severity is not shown here: the header blocks carry it, in the severity picker.
 */
export const InvestigationLiveState: React.FC<LiveStateSlotRenderProps> = ({ conversationId }) => {
  const { data } = useInvestigation(conversationId);
  const failure = data ? getInvestigationFailure(data) : undefined;

  return (
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
      {data?.in_progress && (
        <EuiFlexItem grow={false}>
          <EuiFlexGroup
            gutterSize="xs"
            alignItems="center"
            responsive={false}
            data-test-subj="investigationRunningState"
          >
            <EuiFlexItem grow={false}>
              <GradientLabel>{RUNNING_LABEL}</GradientLabel>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <InvestigatingTypingDots />
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
      )}
      {failure && (
        <EuiFlexItem grow={false}>
          <EuiFlexGroup
            gutterSize="s"
            alignItems="center"
            responsive={false}
            data-test-subj={`investigationFailureState-${failure}`}
          >
            <EuiFlexItem grow={false}>
              <EuiText size="relative" color="subdued" component="span" aria-hidden>
                •
              </EuiText>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiText
                size="relative"
                color={failure === 'failed' ? 'danger' : 'warning'}
                component="span"
              >
                {failure === 'failed' ? FAILED_LABEL : INCOMPLETE_LABEL}
              </EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
};
