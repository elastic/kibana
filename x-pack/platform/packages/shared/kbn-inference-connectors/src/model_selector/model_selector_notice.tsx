/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiCallOut } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

interface ModelSelectorNoticeProps {
  onDismiss: () => void;
  'data-test-subj': string;
}

export const ModelSelectorNotice = ({
  onDismiss,
  'data-test-subj': dataTestSubj,
}: ModelSelectorNoticeProps) => (
  <EuiCallOut
    announceOnMount
    size="s"
    color="primary"
    title={i18n.translate('inferenceConnectors.modelSelector.compatibilityNotice', {
      defaultMessage: 'Models shown based on feature compatibility.',
    })}
    onDismiss={onDismiss}
    dismissButtonProps={{ 'data-test-subj': `${dataTestSubj}NoticeDismissButton` }}
    data-test-subj={`${dataTestSubj}Notice`}
  />
);
