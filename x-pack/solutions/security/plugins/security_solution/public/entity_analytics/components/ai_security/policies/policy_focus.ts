/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { useFlyoutApi } from '../../../../flyout_v2/use_flyout_api';
import {
  getPolicy,
  type AiPolicyId,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';

interface PolicyFocus {
  readonly policyId: AiPolicyId;
  readonly revision?: number;
}

export const useOpenPolicy = (): ((focus: PolicyFocus) => void) => {
  const { openAiPolicyFlyout } = useFlyoutApi();
  return useCallback(
    ({ policyId, revision }) => {
      const policy = getPolicy(policyId);
      if (policy) openAiPolicyFlyout({ policyId, revision, title: policy.name });
    },
    [openAiPolicyFlyout]
  );
};
