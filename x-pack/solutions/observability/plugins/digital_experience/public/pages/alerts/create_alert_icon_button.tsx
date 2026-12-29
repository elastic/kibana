/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonIcon, EuiToolTip } from '@elastic/eui';
import { CREATE_ALERT_LABEL } from '../../labels';
import { useCreateAlert, type CreateAlertPrefill } from './create_alert_context';

/** Compact bell icon button opening the Create Alert flyout prefilled with a view's context. */
export function CreateAlertIconButton({
  prefill,
  tooltip = CREATE_ALERT_LABEL,
  ariaLabel,
  'data-test-subj': dataTestSubj,
}: {
  prefill: CreateAlertPrefill;
  tooltip?: string;
  ariaLabel?: string;
  'data-test-subj'?: string;
}) {
  const { canManageRules, openCreateAlert } = useCreateAlert();

  if (!canManageRules) {
    return null;
  }

  return (
    <EuiToolTip content={tooltip}>
      <EuiButtonIcon
        iconType="bell"
        size="xs"
        color="text"
        aria-label={ariaLabel ?? tooltip}
        onClick={() => openCreateAlert(prefill)}
        data-test-subj={dataTestSubj ?? 'digitalExperienceCreateAlertButton'}
      />
    </EuiToolTip>
  );
}
