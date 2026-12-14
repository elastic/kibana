/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiLink,
  EuiLoadingSpinner,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { Controller, useFormContext, useWatch } from 'react-hook-form';
import {
  AGENT_BUILDER_UI_EBT,
  defaultAgentToolIds,
  type AgentDefinition,
} from '@kbn/agent-builder-common';
import { getEbtProps } from '@kbn/ebt-click';
import { useSkillsService } from '../../../hooks/skills/use_skills';
import { useToolsService } from '../../../hooks/tools/use_tools';
import { useNavigation } from '../../../hooks/use_navigation';
import { appPaths } from '../../../utils/app_paths';
import { labels } from '../../../utils/i18n';
import { getActiveSkills, getActiveTools } from '../../../utils/tool_selection_utils';
import { AgentSettingsSection } from './settings_section';
import { SwitchRow } from './switch_row';
import type { AgentSettingsFormValues } from './types';

const { editDetails: sectionLabels } = labels.agentOverview;

interface CapabilitiesSectionProps {
  agent?: AgentDefinition;
  ebtElement: string;
  isDisabled?: boolean;
}

interface InUseRowProps {
  label: string;
  count: number;
  isLoading: boolean;
  href: string;
  'data-test-subj': string;
}

const InUseRow: React.FC<InUseRowProps> = ({
  label,
  count,
  isLoading,
  href,
  'data-test-subj': dataTestSubj,
}) => (
  <EuiFlexGroup alignItems="center" gutterSize="l" responsive={false} data-test-subj={dataTestSubj}>
    <EuiFlexItem>
      <EuiText size="s">{label}</EuiText>
    </EuiFlexItem>
    <EuiFlexItem grow={false}>
      {isLoading ? (
        <EuiLoadingSpinner size="s" />
      ) : (
        <EuiText size="s" color={count === 0 ? 'subdued' : undefined}>
          <strong data-test-subj={`${dataTestSubj}Count`}>{count}</strong>
        </EuiText>
      )}
    </EuiFlexItem>
    <EuiFlexItem grow={false}>
      <EuiLink href={href} data-test-subj={`${dataTestSubj}Manage`}>
        {sectionLabels.manageLink}
      </EuiLink>
    </EuiFlexItem>
  </EuiFlexGroup>
);

const InUseRows: React.FC<{ agent: AgentDefinition; enableElasticCapabilities: boolean }> = ({
  agent,
  enableElasticCapabilities,
}) => {
  const { skills, isLoading: skillsLoading } = useSkillsService();
  const { tools, isLoading: toolsLoading } = useToolsService();
  const { createAgentBuilderUrl } = useNavigation();

  const skillsCount = useMemo(
    () => getActiveSkills(skills, agent.configuration?.skill_ids, enableElasticCapabilities).length,
    [skills, agent.configuration?.skill_ids, enableElasticCapabilities]
  );

  const defaultToolIdSet = useMemo(() => new Set<string>(defaultAgentToolIds), []);
  const toolsCount = useMemo(
    () =>
      getActiveTools(
        tools,
        agent.configuration?.tools ?? [],
        enableElasticCapabilities,
        defaultToolIdSet
      ).length,
    [tools, agent.configuration?.tools, enableElasticCapabilities, defaultToolIdSet]
  );

  const connectorsCount = agent.configuration?.connector_ids?.length ?? 0;
  const agentId = agent.id;

  return (
    <>
      <EuiSpacer size="l" />
      <EuiTitle size="xxs">
        <h4>{sectionLabels.inUseTitle}</h4>
      </EuiTitle>
      <EuiSpacer size="s" />
      <InUseRow
        label={sectionLabels.inUseSkills}
        count={skillsCount}
        isLoading={skillsLoading}
        href={createAgentBuilderUrl(appPaths.agent.skills({ agentId }))}
        data-test-subj="agentSettingsInUseSkills"
      />
      <EuiHorizontalRule margin="s" />
      <InUseRow
        label={sectionLabels.inUseConnectors}
        count={connectorsCount}
        isLoading={false}
        href={createAgentBuilderUrl(appPaths.agent.connectors({ agentId }))}
        data-test-subj="agentSettingsInUseConnectors"
      />
      <EuiHorizontalRule margin="s" />
      <InUseRow
        label={sectionLabels.inUseTools}
        count={toolsCount}
        isLoading={toolsLoading}
        href={createAgentBuilderUrl(appPaths.agent.tools({ agentId }))}
        data-test-subj="agentSettingsInUseTools"
      />
    </>
  );
};

/**
 * The built-in capabilities switch, plus the counts of skills, connectors and tools in use when an
 * agent is given.
 */
export const CapabilitiesSection: React.FC<CapabilitiesSectionProps> = ({
  agent,
  ebtElement,
  isDisabled = false,
}) => {
  const { control } = useFormContext<AgentSettingsFormValues>();
  const enableElasticCapabilities =
    useWatch({ control, name: 'configuration.enable_elastic_capabilities' }) ?? false;

  return (
    <AgentSettingsSection
      title={sectionLabels.capabilitiesTitle}
      description={sectionLabels.capabilitiesDescription}
      data-test-subj="agentSettingsCapabilitiesSection"
    >
      <Controller
        name="configuration.enable_elastic_capabilities"
        control={control}
        render={({ field: { onChange, value } }) => (
          <SwitchRow
            title={sectionLabels.autoIncludeTitle}
            description={sectionLabels.autoIncludeDescription}
            checked={value}
            onChange={(e) => onChange(e.target.checked)}
            disabled={isDisabled}
            data-test-subj="agentSettingsEnableElasticCapabilitiesSwitch"
            {...getEbtProps({
              element: ebtElement,
              action: AGENT_BUILDER_UI_EBT.action.agentOverview.ELASTIC_CAPABILITIES_TOGGLE,
              detail: AGENT_BUILDER_UI_EBT.entity.AGENT,
            })}
          />
        )}
      />

      {agent && <InUseRows agent={agent} enableElasticCapabilities={enableElasticCapabilities} />}
    </AgentSettingsSection>
  );
};
