/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiIcon,
  EuiSpacer,
  EuiSuperSelect,
  EuiText,
} from '@elastic/eui';
import type { IconType } from '@elastic/eui';
import {
  AgentAccessControlMode,
  ACCESS_CONTROL_MODE_ICON,
  agentBuilderDefaultAgentId,
} from '@kbn/agent-builder-common';
import { Controller, useFormContext } from 'react-hook-form';
import { labels } from '../../../utils/i18n';
import {
  ACCESS_CONTROL_MODE_LABELS,
  ACCESS_CONTROL_MODE_TOOLTIPS,
} from '../../../utils/access_control_mode_i18n';
import { AgentSettingsSection } from './settings_section';
import type { AgentSettingsFormValues } from './types';

const { editDetails: sectionLabels } = labels.agentOverview;

interface AccessSectionProps {
  canChangeAccessControlMode: boolean;
  agentId?: string;
  isDisabled?: boolean;
  children?: React.ReactNode;
}

const renderAccessControlModeOption = ({ icon, label }: { icon: IconType; label: string }) => (
  <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
    <EuiFlexItem grow={false}>
      <EuiIcon type={icon} aria-hidden={true} />
    </EuiFlexItem>
    <EuiFlexItem>{label}</EuiFlexItem>
  </EuiFlexGroup>
);

const accessControlModeOptions = [
  {
    value: AgentAccessControlMode.Private,
    inputDisplay: renderAccessControlModeOption({
      icon: ACCESS_CONTROL_MODE_ICON[AgentAccessControlMode.Private],
      label: ACCESS_CONTROL_MODE_LABELS[AgentAccessControlMode.Private],
    }),
    dropdownDisplay: (
      <EuiFlexGroup direction="column" gutterSize="xs" responsive={false}>
        <EuiFlexItem>
          {renderAccessControlModeOption({
            icon: ACCESS_CONTROL_MODE_ICON[AgentAccessControlMode.Private],
            label: ACCESS_CONTROL_MODE_LABELS[AgentAccessControlMode.Private],
          })}
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiText size="xs" color="subdued">
            {ACCESS_CONTROL_MODE_TOOLTIPS[AgentAccessControlMode.Private]}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    ),
  },
  {
    value: AgentAccessControlMode.Shared,
    inputDisplay: renderAccessControlModeOption({
      icon: ACCESS_CONTROL_MODE_ICON[AgentAccessControlMode.Shared],
      label: ACCESS_CONTROL_MODE_LABELS[AgentAccessControlMode.Shared],
    }),
    dropdownDisplay: (
      <EuiFlexGroup direction="column" gutterSize="xs" responsive={false}>
        <EuiFlexItem>
          {renderAccessControlModeOption({
            icon: ACCESS_CONTROL_MODE_ICON[AgentAccessControlMode.Shared],
            label: ACCESS_CONTROL_MODE_LABELS[AgentAccessControlMode.Shared],
          })}
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiText size="xs" color="subdued">
            {ACCESS_CONTROL_MODE_TOOLTIPS[AgentAccessControlMode.Shared]}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    ),
  },
  {
    value: AgentAccessControlMode.Public,
    inputDisplay: renderAccessControlModeOption({
      icon: ACCESS_CONTROL_MODE_ICON[AgentAccessControlMode.Public],
      label: ACCESS_CONTROL_MODE_LABELS[AgentAccessControlMode.Public],
    }),
    dropdownDisplay: (
      <EuiFlexGroup direction="column" gutterSize="xs" responsive={false}>
        <EuiFlexItem>
          {renderAccessControlModeOption({
            icon: ACCESS_CONTROL_MODE_ICON[AgentAccessControlMode.Public],
            label: ACCESS_CONTROL_MODE_LABELS[AgentAccessControlMode.Public],
          })}
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiText size="xs" color="subdued">
            {ACCESS_CONTROL_MODE_TOOLTIPS[AgentAccessControlMode.Public]}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    ),
  },
];

const legendRows = [
  [sectionLabels.accessLegendPublicLabel, sectionLabels.accessLegendPublicDescription],
  [sectionLabels.accessLegendSharedLabel, sectionLabels.accessLegendSharedDescription],
  [sectionLabels.accessLegendPrivateLabel, sectionLabels.accessLegendPrivateDescription],
];

export const AccessSection: React.FC<AccessSectionProps> = ({
  canChangeAccessControlMode,
  agentId,
  isDisabled = false,
  children,
}) => {
  const { control, formState } = useFormContext<AgentSettingsFormValues>();
  const isDefaultAgent = agentId === agentBuilderDefaultAgentId;
  const helpText = isDefaultAgent
    ? sectionLabels.accessControlModeDefaultAgentReason
    : !canChangeAccessControlMode
      ? sectionLabels.accessControlModeDisabledReason
      : undefined;

  return (
    <AgentSettingsSection
      title={sectionLabels.accessTitle}
      description={sectionLabels.accessDescription}
      data-test-subj="agentSettingsAccessSection"
    >
      <EuiFormRow
        label={sectionLabels.accessControlModeLabel}
        helpText={helpText}
        isInvalid={!!formState.errors.access_control?.access_mode}
        error={formState.errors.access_control?.access_mode?.message}
        fullWidth
      >
        <Controller
          name="access_control.access_mode"
          control={control}
          render={({ field: { onChange, value } }) => (
            <EuiSuperSelect
              fullWidth
              options={accessControlModeOptions}
              valueOfSelected={value}
              onChange={onChange}
              disabled={isDisabled || !canChangeAccessControlMode}
              aria-label={sectionLabels.accessControlModeAriaLabel}
              data-test-subj="agentSettingsAccessControlModeSelect"
            />
          )}
        />
      </EuiFormRow>
      <EuiSpacer size="s" />
      <EuiFlexGroup
        direction="column"
        gutterSize="xs"
        responsive={false}
        data-test-subj="agentSettingsAccessLegend"
      >
        {legendRows.map(([label, description]) => (
          <EuiFlexItem key={label} grow={false}>
            <EuiText size="s" color="subdued">
              <strong>{label}</strong> {description}
            </EuiText>
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>
      {children}
    </AgentSettingsSection>
  );
};
