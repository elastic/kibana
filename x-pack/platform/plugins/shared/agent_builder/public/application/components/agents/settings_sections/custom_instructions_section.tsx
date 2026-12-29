/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiMarkdownEditor } from '@elastic/eui';
import { Controller, useFormContext } from 'react-hook-form';
import { labels } from '../../../utils/i18n';
import { AgentSettingsSection } from './settings_section';
import type { AgentSettingsFormValues } from './types';

const { editDetails: sectionLabels } = labels.agentOverview;

interface CustomInstructionsSectionProps {
  isDisabled?: boolean;
}

export const CustomInstructionsSection: React.FC<CustomInstructionsSectionProps> = ({
  isDisabled = false,
}) => {
  const { control } = useFormContext<AgentSettingsFormValues>();

  return (
    <AgentSettingsSection
      title={sectionLabels.instructionsTitle}
      description={sectionLabels.instructionsDescription}
      data-test-subj="agentSettingsInstructionsSection"
    >
      <Controller
        name="configuration.instructions"
        control={control}
        render={({ field: { onChange, value } }) => (
          <EuiMarkdownEditor
            onChange={onChange}
            value={value ?? ''}
            height={240}
            readOnly={isDisabled}
            aria-label={sectionLabels.instructionsTitle}
            placeholder={sectionLabels.instructionsPlaceholder}
            data-test-subj="agentSettingsInstructionsInput"
          />
        )}
      />
    </AgentSettingsSection>
  );
};
