/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiEmptyPrompt, EuiPanel, EuiSpacer, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { SamplingDiagram } from './sampling_diagram';

export function TailBasedSamplingEmptyState() {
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
    />
  );
}
