/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Immutable } from '../../../../../../../common/endpoint/types';
import type { PolicyDetailsState } from '../../../types';
import {
  MANAGEMENT_DEFAULT_PAGE,
  MANAGEMENT_DEFAULT_PAGE_SIZE,
} from '../../../../../common/constants';

/**
 * Return a fresh copy of initial state, since we mutate state in the reducer.
 */
export const initialPolicyDetailsState: () => Immutable<PolicyDetailsState> = () => ({
  policyItem: undefined,
  isLoading: false,
  agentStatusSummary: {
    error: 0,
    events: 0,
    offline: 0,
    online: 0,
    updating: 0,
    uninstalled: 0,
    orphaned: 0,
    total: 0,
    other: 0,
    all: 0,
    active: 0,
  },
  artifacts: {
    location: {
      page: MANAGEMENT_DEFAULT_PAGE,
      pageSize: MANAGEMENT_DEFAULT_PAGE_SIZE,
      show: undefined,
      filter: '',
    },
  },
});
