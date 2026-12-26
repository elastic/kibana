/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiCodeBlock, EuiSpacer, EuiText } from '@elastic/eui';

import { simulatedErrorStrings } from './create_dataset_wizard_i18n';
import type { EsErrorDetails } from './es_error_details';

export interface EsErrorMessageProps {
  error: EsErrorDetails;
  /**
   * Renders in the `data-test-subj` of the error type (`<prefix>Type`) and of the copyable reason
   * (`<prefix>Detail`).
   */
  testSubjPrefix: string;
}

const getTypeLabel = (type?: string, status?: number): string | undefined => {
  if (!type) {
    return undefined;
  }
  return status === undefined
    ? simulatedErrorStrings.errorTypeLabel(type)
    : simulatedErrorStrings.errorTypeWithStatusLabel(type, status);
};

/**
 * Shows an Elasticsearch error the way Discover does: the reason in a copyable code block, with the
 * error type and status above it.
 */
export const EsErrorMessage = ({ error, testSubjPrefix }: EsErrorMessageProps) => {
  const { type, status, reason } = error;

  const typeLabel = getTypeLabel(type, status);

  return (
    <EuiText size="s" textAlign="left">
      {typeLabel ? (
        <EuiText size="xs" color="subdued" data-test-subj={`${testSubjPrefix}Type`}>
          <p>{typeLabel}</p>
        </EuiText>
      ) : null}
      <EuiSpacer size="xs" />
      <EuiCodeBlock isCopyable paddingSize="s" data-test-subj={`${testSubjPrefix}Detail`}>
        {reason}
      </EuiCodeBlock>
    </EuiText>
  );
};
