/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiSpacer } from '@elastic/eui';
import { labels } from '../../../utils/i18n';
import { AutoApprovedApisSection } from './auto_approved_apis_section';
import { AgentSettingsSection } from './settings_section';
import { SubagentsSection } from './subagents_section';

const { editDetails: flyoutLabels } = labels.agentOverview;

interface DelegationSectionProps {
  agentId: string;
  canEditApprovals: boolean;
}

export const DelegationSection: React.FC<DelegationSectionProps> = ({
  agentId,
  canEditApprovals,
}) => (
  <AgentSettingsSection
    title={flyoutLabels.delegationTitle}
    description={flyoutLabels.delegationDescription}
    data-test-subj="editDetailsDelegationSection"
  >
    <SubagentsSection agentId={agentId} />
    <EuiSpacer size="l" />
    <AutoApprovedApisSection agentId={agentId} canEdit={canEditApprovals} />
  </AgentSettingsSection>
);
