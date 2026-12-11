/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AppHeaderMenu } from '@kbn/app-header';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS } from '../../ebt_constants';
import { CREATE_SLO_LABEL } from '../../labels';
import { useSlos, type CreateSloPrefill } from './slo_context';

type AppHeaderMenuItem = NonNullable<AppHeaderMenu['items']>[number];

/**
 * The header action opening the Create SLO flyout for an application, for users who can write
 * SLOs. `undefined` without a `prefill`, e.g. for an application of Classic RUM.
 */
export const useCreateSloMenuItem = (
  prefill: CreateSloPrefill | undefined
): AppHeaderMenuItem | undefined => {
  const { canWriteSlos, openCreateSlo } = useSlos();
  if (!canWriteSlos || !prefill) {
    return undefined;
  }
  return {
    id: 'createSlo',
    order: 3,
    label: CREATE_SLO_LABEL,
    iconType: 'visGauge',
    testId: 'digitalExperienceHeaderCreateSlo',
    ebt: { action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CREATE_SLO },
    run: () => openCreateSlo(prefill),
  };
};
