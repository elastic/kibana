/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiAccordion,
  EuiDescribedFormGroup,
  EuiForm,
  EuiHorizontalRule,
  EuiSpacer,
  EuiTitle,
} from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import styled from 'styled-components';

import type { NewAgentPolicy, AgentPolicy } from '../../../types';
import { useAuthz, useStartServices } from '../../../../../hooks';
import { ExperimentalFeaturesService } from '../../../../../services';

import { ConfiguredSettings } from '../../../components/form_settings';
import { getAgentPolicyAdvancedSettingsConfig } from '../../../components/form_settings/agent_policy_advanced_settings';

import { AgentPolicyAdvancedOptionsContent } from './agent_policy_advanced_fields';
import { AgentPolicyGeneralFields } from './agent_policy_general_fields';
import { AgentPolicyFormSystemMonitoringCheckbox } from './agent_policy_system_monitoring_field';
import type { ValidationResults } from './agent_policy_validation';

const StyledEuiAccordion = styled(EuiAccordion)`
  .ingest-active-button {
    color: ${(props) => props.theme.eui.euiColorPrimary};
  }
`;

interface Props {
  agentPolicy: Partial<NewAgentPolicy | AgentPolicy>;
  updateAgentPolicy: (u: Partial<NewAgentPolicy | AgentPolicy>) => void;
  withSysMonitoring: boolean;
  updateSysMonitoring: (newValue: boolean) => void;
  validation: ValidationResults;
  isEditing?: boolean;
  /** Tamper protection state of the saved policy (edit mode only). */
  isSavedPolicyProtected?: boolean;
  // form error state is passed up to the form
  updateAdvancedSettingsHasErrors: (hasErrors: boolean) => void;
  setInvalidSpaceError: (hasErrors: boolean) => void;
}
const AgentPolicyFormContext = React.createContext<
  | {
      agentPolicy: Partial<NewAgentPolicy | AgentPolicy> & { [key: string]: any };
      updateAgentPolicy: (u: Partial<NewAgentPolicy | AgentPolicy>) => void;
      updateAdvancedSettingsHasErrors: (hasErrors: boolean) => void;
      setInvalidSpaceError: (hasErrors: boolean) => void;
    }
  | undefined
>(undefined);

export const useAgentPolicyFormContext = () => {
  return React.useContext(AgentPolicyFormContext);
};

export const AgentPolicyForm: React.FunctionComponent<Props> = ({
  agentPolicy,
  updateAgentPolicy,
  withSysMonitoring,
  updateSysMonitoring,
  validation,
  isEditing = false,
  isSavedPolicyProtected,
  updateAdvancedSettingsHasErrors,
  setInvalidSpaceError,
}) => {
  const authz = useAuthz();
  const { docLinks } = useStartServices();
  // agentless policies are managed by Elastic: their settings are read-only
  const isDisabled = !authz.fleet.allAgentPolicies || !!agentPolicy?.supports_agentless;
  const { enableIncludeTagsInEvents } = ExperimentalFeaturesService.get();
  const agentPolicyAdvancedSettings = getAgentPolicyAdvancedSettingsConfig(
    docLinks.links.fleet
  ).map((setting) =>
    setting.api_field.name === 'agent_features_include_tags_in_events_enabled'
      ? { ...setting, hidden: !enableIncludeTagsInEvents }
      : setting
  );

  const generalSettingsWrapper = (children: JSX.Element[]) => (
    <EuiDescribedFormGroup
      fullWidth
      title={
        <h3>
          <FormattedMessage
            id="xpack.fleet.policyForm.generalSettingsGroupTitle"
            defaultMessage="General settings"
          />
        </h3>
      }
      description={
        <FormattedMessage
          id="xpack.fleet.policyForm.generalSettingsGroupDescription"
          defaultMessage="Choose a name and description for your agent policy."
        />
      }
    >
      {children}
    </EuiDescribedFormGroup>
  );

  return (
    <AgentPolicyFormContext.Provider
      value={{
        agentPolicy,
        updateAgentPolicy,
        updateAdvancedSettingsHasErrors,
        setInvalidSpaceError,
      }}
    >
      <EuiForm>
        {!isEditing ? (
          <AgentPolicyGeneralFields
            agentPolicy={agentPolicy}
            updateAgentPolicy={updateAgentPolicy}
            validation={validation}
            disabled={isDisabled}
          />
        ) : (
          generalSettingsWrapper([
            <AgentPolicyGeneralFields
              agentPolicy={agentPolicy}
              updateAgentPolicy={updateAgentPolicy}
              validation={validation}
              disabled={isDisabled}
            />,
          ])
        )}
        {!isEditing ? (
          <AgentPolicyFormSystemMonitoringCheckbox
            withSysMonitoring={withSysMonitoring}
            updateSysMonitoring={updateSysMonitoring}
            dataOutputId={agentPolicy.data_output_id}
          />
        ) : null}
        {!isEditing ? (
          <>
            <EuiHorizontalRule />
            <EuiSpacer size="xs" />
            <StyledEuiAccordion
              id="advancedOptions"
              data-test-subj="advancedOptionsButton"
              buttonContent={
                <FormattedMessage
                  id="xpack.fleet.agentPolicyForm.advancedOptionsToggleLabel"
                  defaultMessage="Advanced options"
                />
              }
              buttonClassName="ingest-active-button"
            >
              <EuiSpacer size="l" />
              <AgentPolicyAdvancedOptionsContent
                agentPolicy={agentPolicy}
                updateAgentPolicy={updateAgentPolicy}
                validation={validation}
                setInvalidSpaceError={setInvalidSpaceError}
              />
              <>
                <EuiSpacer size="xl" />

                <EuiTitle>
                  <h3>
                    <FormattedMessage
                      id="xpack.fleet.agentPolicyForm.advancedSettingsTitle"
                      defaultMessage="Advanced settings"
                    />
                  </h3>
                </EuiTitle>
                <EuiSpacer size="m" />
                <ConfiguredSettings
                  configuredSettings={agentPolicyAdvancedSettings}
                  disabled={isDisabled}
                />
              </>
            </StyledEuiAccordion>
          </>
        ) : (
          <>
            <AgentPolicyAdvancedOptionsContent
              agentPolicy={agentPolicy}
              updateAgentPolicy={updateAgentPolicy}
              validation={validation}
              setInvalidSpaceError={setInvalidSpaceError}
              disabled={isDisabled}
              isSavedPolicyProtected={isSavedPolicyProtected}
            />
            <>
              <EuiSpacer size="xl" />

              <EuiTitle>
                <h3>
                  <FormattedMessage
                    id="xpack.fleet.agentPolicyForm.advancedSettingsTitle"
                    defaultMessage="Advanced settings"
                  />
                </h3>
              </EuiTitle>
              <EuiSpacer size="m" />
              <ConfiguredSettings
                configuredSettings={agentPolicyAdvancedSettings}
                disabled={isDisabled || !!agentPolicy?.is_managed}
              />
            </>
            <EuiSpacer size="xl" />
          </>
        )}
      </EuiForm>
    </AgentPolicyFormContext.Provider>
  );
};
