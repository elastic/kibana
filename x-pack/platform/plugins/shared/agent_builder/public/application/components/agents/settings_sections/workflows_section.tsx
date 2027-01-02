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

const { editDetails: sectionLabels } = labels.agentOverview;

interface WorkflowBlockProps {
  title: string;
  description: string;
  fieldName: 'configuration.workflow_ids' | 'configuration.post_execution_workflow_ids';
  adminOnlyReason: string;
  isDisabled: boolean;
}

const WorkflowBlock: React.FC<WorkflowBlockProps> = ({
  title,
  description,
  fieldName,
  adminOnlyReason,
  isDisabled,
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
        label={sectionLabels.workflowLabel}
        labelAppend={
          <EuiText size="xs" color="subdued">
            {labels.common.optional}
          </EuiText>
        }
        helpText={!isAdmin ? adminOnlyReason : undefined}
        fullWidth
      >
        <WorkflowPicker
          name={fieldName}
          singleSelection={false}
          isDisabled={isDisabled || !isAdmin}
        />
      </EuiFormRow>
    </>
  );
};

interface WorkflowsSectionProps {
  isDisabled?: boolean;
}

export const WorkflowsSection: React.FC<WorkflowsSectionProps> = ({ isDisabled = false }) => (
  <AgentSettingsSection
    title={sectionLabels.workflowsTitle}
    description={sectionLabels.workflowsDescription}
    data-test-subj="agentSettingsWorkflowsSection"
  >
    <WorkflowBlock
      title={sectionLabels.workflowTitle}
      description={sectionLabels.workflowDescription}
      fieldName="configuration.workflow_ids"
      adminOnlyReason={sectionLabels.workflowAdminOnlyReason}
      isDisabled={isDisabled}
    />
    <EuiSpacer size="l" />
    <WorkflowBlock
      title={sectionLabels.postExecutionWorkflowTitle}
      description={sectionLabels.postExecutionWorkflowDescription}
      fieldName="configuration.post_execution_workflow_ids"
      adminOnlyReason={sectionLabels.postExecutionWorkflowAdminOnlyReason}
      isDisabled={isDisabled}
    />
  </AgentSettingsSection>
);
