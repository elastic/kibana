/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiHorizontalRule, EuiSpacer } from '@elastic/eui';
import {
  agentBuilderDefaultAgentId,
  AGENT_BUILDER_UI_EBT,
  type UserIdAndName,
} from '@kbn/agent-builder-common';
import { Controller, useFormContext, useWatch } from 'react-hook-form';
import { KbnInfoCallout } from '@kbn/ui-callout';
import { AccessForm } from '../../access/access_form';
import { labels } from '../../../../utils/i18n';
import { useKibana } from '../../../../hooks/use_kibana';
import { isWorkflowsUiEnabled } from '../../../../utils/is_workflows_ui_enabled';
import { AccessSection } from '../../settings_sections/access_section';
import { AiIndicesSection } from '../../settings_sections/ai_indices_section';
import { CapabilitiesSection } from '../../settings_sections/capabilities_section';
import { CustomInstructionsSection } from '../../settings_sections/custom_instructions_section';
import { DelegationSection } from '../../settings_sections/delegation_section';
import { IdentificationSection } from '../../settings_sections/identification_section';
import { WorkflowsSection } from '../../settings_sections/workflows_section';
import type { AgentFormData } from '../agent_form';

interface AgentSettingsTabProps {
  isCreateMode: boolean;
  isFormDisabled: boolean;
  canChangeAccessControl: boolean;
  canChangeApprovals: boolean;
  /** The agent runs as a service account and the caller cannot edit it. */
  isBoundReadOnly: boolean;
  owner?: UserIdAndName;
  agentId?: string;
}

export const AgentSettingsTab: React.FC<AgentSettingsTabProps> = ({
  isCreateMode,
  isFormDisabled,
  canChangeAccessControl,
  canChangeApprovals,
  isBoundReadOnly,
  owner,
  agentId,
}) => {
  const { control } = useFormContext<AgentFormData>();
  const {
    services: { uiSettings },
  } = useKibana();

  const currentAccessControlMode = useWatch({ control, name: 'access_control.access_mode' });

  // Lightweight projection used only by AccessForm to filter selectable access control roles.
  // The real entries come from the form's `access_control.entries` field via Controller
  // (seeded from the loaded agent in `useAgentEdit`), not from local state.
  const accessFormAgent = useMemo(
    () => ({
      access_control: { access_mode: currentAccessControlMode, entries: [] },
    }),
    [currentAccessControlMode]
  );

  const showWorkflowSection = isWorkflowsUiEnabled(uiSettings);
  const showPeople = !isCreateMode && agentId !== agentBuilderDefaultAgentId;

  return (
    <>
      {isBoundReadOnly && (
        <>
          <KbnInfoCallout
            announceOnMount
            title={labels.executionIdentity.configurationLockedTitle}
            text={labels.executionIdentity.configurationLockedDescription}
            size="s"
            data-test-subj="agentSettingsConfigurationLockedCallout"
          />
          <EuiSpacer size="l" />
        </>
      )}
      <EuiSpacer size="l" />

      <IdentificationSection
        agentIdField={{ isEditable: isCreateMode }}
        isDisabled={isFormDisabled}
      />

      <EuiHorizontalRule margin="xl" />
      <AccessSection
        canChangeAccessControlMode={canChangeAccessControl}
        agentId={agentId}
        isDisabled={isFormDisabled}
      >
        {showPeople && (
          <>
            <EuiSpacer size="m" />
            <Controller
              name="access_control.entries"
              control={control}
              render={({ field }) => (
                <AccessForm
                  agent={accessFormAgent}
                  entries={field.value ?? []}
                  owner={owner}
                  isDisabled={isFormDisabled || !canChangeAccessControl}
                  onChange={field.onChange}
                />
              )}
            />
          </>
        )}
      </AccessSection>

      <AiIndicesSection agentId={agentId} isDisabled={isFormDisabled} />

      <EuiHorizontalRule margin="xl" />
      <CapabilitiesSection
        ebtElement={AGENT_BUILDER_UI_EBT.element.pageContent}
        isDisabled={isFormDisabled}
      />

      <EuiHorizontalRule margin="xl" />
      <CustomInstructionsSection isDisabled={isFormDisabled} />

      {showWorkflowSection && (
        <>
          <EuiHorizontalRule margin="xl" />
          <WorkflowsSection isDisabled={isFormDisabled} />
        </>
      )}

      <EuiHorizontalRule margin="xl" />
      <DelegationSection
        agentId={agentId}
        canEditApprovals={canChangeApprovals}
        isDisabled={isFormDisabled}
      />
    </>
  );
};
