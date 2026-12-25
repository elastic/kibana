/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiBetaBadge } from '@elastic/eui';
import React from 'react';
import { i18n } from '@kbn/i18n';

/** Marks a Workflow Forms surface as technical preview. */
export const FormsTechnicalPreviewBadge = (): React.JSX.Element => (
  <EuiBetaBadge
    label={i18n.translate('workflows.forms.technicalPreviewLabel', {
      defaultMessage: 'Technical preview',
    })}
    size="s"
    color="hollow"
    tooltipContent={i18n.translate('workflows.forms.technicalPreviewTooltip', {
      defaultMessage:
        'Workflow forms are in technical preview and may change or be removed in a future release. They are not covered by the support SLA.',
    })}
    data-test-subj="workflowFormsTechnicalPreviewBadge"
  />
);
