/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFormRow, EuiSpacer, EuiText, EuiTitle } from '@elastic/eui';
import { useUiPrivileges } from '../../../hooks/use_ui_privileges';
import { labels } from '../../../utils/i18n';
import { WorkflowPicker } from '../../tools/form/components/workflow/workflow_picker';
import { AgentSettingsSection, subheadingDescriptionStyles } from './settings_section';

const { editDetails: flyoutLabels } = labels.agentOverview;

interface WorkflowBlockProps {
  title: string;
  description: string;
  fieldName: 'configuration.workflow_ids' | 'configuration.post_execution_workflow_ids';
  adminOnlyReason: string;
}

const WorkflowBlock: React.FC<WorkflowBlockProps> = ({
  title,
  description,
  fieldName,
  adminOnlyReason,
}) => {
  const { isAdmin } = useUiPrivileges();

  return (
    <>
      <EuiTitle size="xxs">
        <h4>{title}</h4>
      </EuiTitle>
      <EuiSpacer size="xs" />
      <EuiText size="s" color="subdued" component="p" css={subheadingDescriptionStyles}>
        {description}
      </EuiText>
      <EuiSpacer size="s" />
      <EuiFormRow
        label={flyoutLabels.workflowLabel}
        labelAppend={
          <EuiText size="xs" color="subdued">
            {labels.common.optional}
          </EuiText>
        }
        helpText={!isAdmin ? adminOnlyReason : undefined}
        fullWidth
      >
        <WorkflowPicker name={fieldName} singleSelection={false} isDisabled={!isAdmin} />
      </EuiFormRow>
    </>
  );
};

export const WorkflowsSection: React.FC = () => (
  <AgentSettingsSection
    title={flyoutLabels.workflowsTitle}
    description={flyoutLabels.workflowsDescription}
    data-test-subj="editDetailsWorkflowsSection"
  >
    <WorkflowBlock
      title={flyoutLabels.workflowTitle}
      description={flyoutLabels.workflowDescription}
      fieldName="configuration.workflow_ids"
      adminOnlyReason={flyoutLabels.workflowAdminOnlyReason}
    />
    <EuiSpacer size="l" />
    <WorkflowBlock
      title={flyoutLabels.postExecutionWorkflowTitle}
      description={flyoutLabels.postExecutionWorkflowDescription}
      fieldName="configuration.post_execution_workflow_ids"
      adminOnlyReason={flyoutLabels.postExecutionWorkflowAdminOnlyReason}
    />
  </AgentSettingsSection>
);
