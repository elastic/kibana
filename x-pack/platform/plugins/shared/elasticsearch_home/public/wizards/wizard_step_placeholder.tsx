/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiPanel, EuiText } from '@elastic/eui';

interface WizardStepPlaceholderProps {
  message: string;
  'data-test-subj': string;
}

/** Subdued panel shown in a step that unlocks after an earlier step is finished. */
export const WizardStepPlaceholder = ({
  message,
  'data-test-subj': testSubj,
}: WizardStepPlaceholderProps) => (
  <EuiPanel color="subdued" hasShadow={false} paddingSize="l" data-test-subj={testSubj}>
    <EuiText size="s" textAlign="center" color="subdued">
      <p>{message}</p>
    </EuiText>
  </EuiPanel>
);
