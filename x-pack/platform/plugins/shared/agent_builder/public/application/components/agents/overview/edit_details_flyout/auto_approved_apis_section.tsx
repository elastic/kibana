/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiSpacer, EuiText, EuiTitle } from '@elastic/eui';
import { Controller, useFormContext } from 'react-hook-form';
import { getAutoApprovedApisDisabledReason } from '../../../../utils/auto_approved_apis';
import { labels } from '../../../../utils/i18n';
import { LazyAutoApprovedApisField } from '../../common/lazy_auto_approved_apis_field';
import { subheadingDescriptionStyles } from './flyout_section';
import type { EditDetailsFormData } from './types';

export interface AutoApprovedApisSectionProps {
  agentId: string;
  canEdit: boolean;
}

export const AutoApprovedApisSection = ({ agentId, canEdit }: AutoApprovedApisSectionProps) => {
  const { control } = useFormContext<EditDetailsFormData>();

  return (
    <div data-test-subj="editDetailsAutoApprovedApisSection">
      <EuiTitle size="xxs">
        <h4>{labels.autoApprovedApis.sectionTitle}</h4>
      </EuiTitle>
      <EuiSpacer size="xs" />
      <EuiText size="s" color="subdued" component="p" css={subheadingDescriptionStyles}>
        {labels.autoApprovedApis.sectionDescription}
      </EuiText>
      <EuiSpacer size="s" />
      <Controller
        name="configuration.auto_approved_apis"
        control={control}
        render={({ field }) => (
          <LazyAutoApprovedApisField
            value={field.value}
            onChange={field.onChange}
            isDisabled={!canEdit}
            disabledReason={getAutoApprovedApisDisabledReason(agentId)}
          />
        )}
      />
    </div>
  );
};
