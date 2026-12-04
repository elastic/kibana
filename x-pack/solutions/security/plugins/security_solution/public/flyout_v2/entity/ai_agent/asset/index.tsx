/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentGroupRow } from '../../../../entity_analytics/components/ai_security/types';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import type { ReviewAlert } from '../../../../entity_analytics/components/ai_security/sessions/build_session_list';

export interface AiAssetFlyoutProps {
  row: AgentGroupRow;
  alerts: readonly ReviewAlert[];
  findings: readonly PolicyFinding[];
  onViewActivity: () => void;
}

export const AiAssetFlyout = (_props: AiAssetFlyoutProps) => null;
