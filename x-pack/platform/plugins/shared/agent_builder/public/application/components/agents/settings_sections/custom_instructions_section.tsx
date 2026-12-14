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
import type { EditDetailsFormData } from './types';

const { editDetails: flyoutLabels } = labels.agentOverview;

export const CustomInstructionsSection: React.FC = () => {
  const { control } = useFormContext<EditDetailsFormData>();

  return (
    <AgentSettingsSection
      title={flyoutLabels.instructionsTitle}
      description={flyoutLabels.instructionsDescription}
      data-test-subj="editDetailsInstructionsSection"
    >
      <Controller
        name="configuration.instructions"
        control={control}
        render={({ field: { onChange, value } }) => (
          <EuiMarkdownEditor
            onChange={onChange}
            value={value ?? ''}
            height={240}
            aria-label={flyoutLabels.instructionsTitle}
            placeholder={flyoutLabels.instructionsPlaceholder}
            data-test-subj="editDetailsInstructionsInput"
          />
        )}
      />
    </AgentSettingsSection>
  );
};
