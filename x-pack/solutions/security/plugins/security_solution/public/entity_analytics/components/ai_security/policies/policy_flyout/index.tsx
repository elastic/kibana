/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AiPolicyId } from '../../../../../../common/entity_analytics/ai_security/policies/policy_definitions';

export interface AiPolicyFlyoutProps {
  policyId: AiPolicyId;
  revision?: number;
}

export const AiPolicyFlyout = (_props: AiPolicyFlyoutProps) => null;
