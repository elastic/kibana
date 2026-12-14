/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiHorizontalRule, EuiSpacer, EuiText, EuiTitle } from '@elastic/eui';
import { Controller, useFormContext } from 'react-hook-form';
import { useIsContextEngineEnabled } from '../../../hooks/use_is_context_engine_enabled';
import { labels } from '../../../utils/i18n';
import { AiIndicesFields, useAiIndices } from '../ai_indices/ai_indices_fields';
import { AgentSettingsSection, subheadingDescriptionStyles } from './settings_section';
import type { EditDetailsFormData } from './types';

const { editDetails: flyoutLabels } = labels.agentOverview;

interface AiIndicesSectionProps {
  agentId: string;
}

/**
 * Picks the AI indices an agent retrieves from.
 */
export const AiIndicesSection: React.FC<AiIndicesSectionProps> = ({ agentId }) => {
  const isContextEngineEnabled = useIsContextEngineEnabled();

  if (!isContextEngineEnabled) {
    return null;
  }

  return <AiIndicesSectionContent agentId={agentId} />;
};

const AiIndicesSectionContent: React.FC<AiIndicesSectionProps> = ({ agentId }) => {
  const { control } = useFormContext<EditDetailsFormData>();
  const { availableAiIndices, inheritedIds, warnings, isLoading, error } = useAiIndices(agentId);

  return (
    <>
      <EuiHorizontalRule margin="xl" />
      <AgentSettingsSection
        title={flyoutLabels.contextTitle}
        description={flyoutLabels.contextDescription}
        data-test-subj="editDetailsAiIndicesSection"
      >
        <EuiTitle size="xxs">
          <h4>{flyoutLabels.aiIndicesTitle}</h4>
        </EuiTitle>
        <EuiSpacer size="xs" />
        <EuiText size="s" color="subdued" component="p" css={subheadingDescriptionStyles}>
          {flyoutLabels.aiIndicesDescription}
        </EuiText>
        <EuiSpacer size="s" />
        <Controller
          name="configuration.ai_indices"
          control={control}
          render={({ field }) => (
            <AiIndicesFields
              aiIndices={availableAiIndices}
              assignedIds={field.value ?? []}
              inheritedIds={inheritedIds}
              warnings={warnings}
              isLoading={isLoading}
              error={error}
              isFormDisabled={false}
              onChange={field.onChange}
            />
          )}
        />
      </AgentSettingsSection>
    </>
  );
};
