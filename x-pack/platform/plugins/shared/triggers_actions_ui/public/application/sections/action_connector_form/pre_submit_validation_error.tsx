/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ReactNode } from 'react';
import { EuiSpacer } from '@elastic/eui';
import { KbnDangerCallout } from '@kbn/ui-callout';

interface PreSubmitValidationErrorProps {
  message: ReactNode;
}

/**
 * Shows the error that stopped a save. A plain string is shown as a danger callout. An element
 * is shown as it is, because a connector type that returns one has already styled it, for
 * example the ServiceNow callouts.
 */
export const PreSubmitValidationError: React.FC<PreSubmitValidationErrorProps> = ({ message }) => {
  if (typeof message === 'string' && message !== '') {
    return (
      <>
        <EuiSpacer size="m" />
        <KbnDangerCallout
          announceOnMount
          size="s"
          title={message}
          data-test-subj="pre-submit-validation-error"
        />
      </>
    );
  }
  return <>{message}</>;
};
