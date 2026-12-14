/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AppHeaderMenu } from '@kbn/app-header';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS } from '../../ebt_constants';
import { CREATE_ALERT_LABEL } from '../../labels';
import { useCreateAlert, type CreateAlertPrefill } from './create_alert_context';

type AppHeaderMenuItem = NonNullable<AppHeaderMenu['items']>[number];

/**
 * The header action opening the Create Alert flyout prefilled with the page's context, for users
 * who can create rules. `undefined` without a `prefill`, e.g. on the Alerts tab.
 */
export const useCreateAlertMenuItem = (
  prefill: CreateAlertPrefill | undefined
): AppHeaderMenuItem | undefined => {
  const { canManageRules, openCreateAlert } = useCreateAlert();
  if (!canManageRules || !prefill) {
    return undefined;
  }
  return {
    id: 'createAlert',
    order: 2,
    label: CREATE_ALERT_LABEL,
    iconType: 'bell',
    testId: 'digitalExperienceHeaderCreateAlert',
    ebt: { action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CREATE_ALERT },
    run: () => openCreateAlert(prefill),
  };
};
