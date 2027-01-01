/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButton,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { SamplingDiagram } from './sampling_diagram';

interface Props {
  onUseRecommended: () => void;
  onAddCustomPolicy: () => void;
}

export function TailBasedSamplingEmptyState({ onUseRecommended, onAddCustomPolicy }: Props) {
  return (
    <EuiEmptyPrompt
      data-test-subj="apmTailBasedSamplingEmptyState"
      paddingSize="l"
      title={
        <h2>
          {i18n.translate('xpack.apm.tailBasedSampling.emptyState.title', {
            defaultMessage: 'Keep the traces that matter. Drop the rest.',
          })}
        </h2>
      }
      body={
        <>
          <EuiText color="subdued">
            <p>
              {i18n.translate('xpack.apm.tailBasedSampling.emptyState.description', {
                defaultMessage:
                  'Cut storage cost and noise, and find problems faster. Add sampling policies to define which traces to keep and which to drop. Each trace is judged once it’s complete, so the decision is based on what actually happened.',
              })}
            </p>
          </EuiText>
          <EuiSpacer size="l" />
          <EuiPanel color="subdued" hasShadow={false} paddingSize="m">
            <SamplingDiagram />
          </EuiPanel>
        </>
      }
      actions={
        <EuiFlexGroup justifyContent="center" gutterSize="s" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButton
              data-test-subj="apmTailBasedSamplingUseRecommendedButton"
              fill
              iconType="plusCircle"
              onClick={onUseRecommended}
            >
              {i18n.translate('xpack.apm.tailBasedSampling.emptyState.useRecommended', {
                defaultMessage: 'Use recommended policies',
              })}
            </EuiButton>
            <EuiSpacer size="s" />
            <EuiText size="xs" color="subdued" textAlign="center">
              <p>
                {i18n.translate('xpack.apm.tailBasedSampling.emptyState.useRecommendedHelp', {
                  defaultMessage:
                    'Keeps traces with error or over 1s, and a random 10% of the rest.',
                })}
              </p>
            </EuiText>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              data-test-subj="apmTailBasedSamplingAddCustomPolicyButton"
              iconType="plusCircle"
              onClick={onAddCustomPolicy}
            >
              {i18n.translate('xpack.apm.tailBasedSampling.emptyState.addCustomPolicy', {
                defaultMessage: 'Add custom policy',
              })}
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      }
    />
  );
}
