/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { EuiLoadingSpinner, EuiText, useEuiTheme } from '@elastic/eui';
import React from 'react';
import { i18n } from '@kbn/i18n';
import type { WorkflowCallPreviewState } from '@kbn/workflows';

const getMessage = (state: WorkflowCallPreviewState): string | undefined => {
  switch (state) {
    case 'loading':
      return i18n.translate('workflowsUi.graphNode.workflowCallLoadingLabel', {
        defaultMessage: 'Loading workflow…',
      });
    case 'waiting':
      return i18n.translate('workflowsUi.graphNode.workflowCallWaitingLabel', {
        defaultMessage: 'Waiting for the child run.',
      });
    case 'unavailable':
      return i18n.translate('workflowsUi.graphNode.workflowCallUnavailableLabel', {
        defaultMessage: 'Workflow preview is unavailable.',
      });
    case 'dynamic':
      return i18n.translate('workflowsUi.graphNode.workflowCallDynamicLabel', {
        defaultMessage: 'Target is resolved at runtime.',
      });
    case 'cycle':
      return i18n.translate('workflowsUi.graphNode.workflowCallCycleLabel', {
        defaultMessage: 'This workflow is already open above.',
      });
    case 'empty':
      return i18n.translate('workflowsUi.graphNode.workflowCallEmptyLabel', {
        defaultMessage: 'This workflow has no steps.',
      });
    case 'partial':
      return i18n.translate('workflowsUi.graphNode.workflowCallPartialLabel', {
        defaultMessage: 'Showing partial run statuses.',
      });
    case 'ready':
      return undefined;
  }
};

export const WorkflowGraphCallStatus = ({ state }: { state: WorkflowCallPreviewState }) => {
  const { euiTheme } = useEuiTheme();
  return (
    <EuiText
      role="status"
      size="xs"
      color="subdued"
      css={{ display: 'flex', alignItems: 'center', gap: euiTheme.size.s }}
    >
      {state === 'loading' && <EuiLoadingSpinner size="s" />}
      {getMessage(state)}
    </EuiText>
  );
};
