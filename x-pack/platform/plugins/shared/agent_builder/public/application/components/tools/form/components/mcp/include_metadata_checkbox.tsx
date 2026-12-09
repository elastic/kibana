/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiCheckbox, EuiFormRow } from '@elastic/eui';
import { Controller, useFormContext } from 'react-hook-form';
import { i18nMessages } from '../../i18n';

interface IncludeMetadataFormData {
  includeMetadata: boolean;
}

export const IncludeMetadataCheckbox = () => {
  const { control } = useFormContext<IncludeMetadataFormData>();

  return (
    <EuiFormRow helpText={i18nMessages.configuration.form.mcp.includeMetadataHelpText}>
      <Controller
        control={control}
        name="includeMetadata"
        render={({ field: { value, onChange, ref, ...field } }) => (
          <EuiCheckbox
            id="agentBuilderMcpToolIncludeMetadata"
            data-test-subj="agentBuilderMcpToolIncludeMetadataCheckbox"
            label={i18nMessages.configuration.form.mcp.includeMetadataLabel}
            checked={value}
            onChange={(e) => onChange(e.target.checked)}
            inputRef={ref}
            {...field}
          />
        )}
      />
    </EuiFormRow>
  );
};
