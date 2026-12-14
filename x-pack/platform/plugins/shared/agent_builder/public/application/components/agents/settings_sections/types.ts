/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentAccessControl } from '@kbn/agent-builder-common';
import type { AutoApprovedApisValue } from '../../../utils/auto_approved_apis';

/**
 * The form values the settings sections read and write. The edit flyout's form holds exactly these;
 * the full-page agent form holds a superset with the same paths.
 */
export interface AgentSettingsFormValues {
  name: string;
  description: string;
  avatar_symbol: string;
  avatar_color: string;
  labels: string[];
  access_control: Pick<AgentAccessControl, 'access_mode'>;
  configuration: {
    enable_elastic_capabilities: boolean;
    workflow_ids: string[];
    post_execution_workflow_ids: string[];
    instructions: string;
    ai_indices: string[];
    subagent_ids: string[];
    approvals?: {
      auto_approved_apis?: AutoApprovedApisValue;
    };
  };
}
