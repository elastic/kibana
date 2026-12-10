/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiSuperSelect, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React from 'react';
import type { LoadedDreamingTemplate } from '../../../../../common/dreaming_templates';
import { CUSTOM_TEMPLATE_ID } from '../../dreaming_setup/use_dreaming_setup_draft';

const startFromScratchLabel = i18n.translate(
  'xpack.contextEngine.aiIndexDetail.dreaming.startFromScratch',
  { defaultMessage: 'Start from scratch' }
);

const startFromScratchDescription = i18n.translate(
  'xpack.contextEngine.aiIndexDetail.dreaming.startFromScratchDescription',
  { defaultMessage: 'Start empty and add your own fact types.' }
);

const placeholder = i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.startingPointHint', {
  defaultMessage: 'Choose a starting point',
});

interface StartingPointSelectProps {
  templates: readonly LoadedDreamingTemplate[];
  /** The picked template id, or `custom` for Start from scratch. */
  value: string | undefined;
  onChange: (id: string) => void;
  isLoading?: boolean;
  isDisabled?: boolean;
  'aria-label'?: string;
}

/** Picks what a new dreaming setup starts from: one of the example configs, or nothing. */
export const StartingPointSelect = ({
  templates,
  value,
  onChange,
  isLoading = false,
  isDisabled = false,
  'aria-label': ariaLabel,
}: StartingPointSelectProps) => (
  <EuiSuperSelect
    fullWidth
    isLoading={isLoading}
    disabled={isDisabled}
    placeholder={placeholder}
    aria-label={
      ariaLabel ??
      i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.startingPointAriaLabel', {
        defaultMessage: 'Starting point',
      })
    }
    valueOfSelected={value}
    onChange={onChange}
    options={[
      ...templates.map(({ id, name, description }) => ({
        value: id,
        inputDisplay: name,
        'data-test-subj': `contextDreamingStartingPoint-${id}`,
        dropdownDisplay: (
          <>
            <strong>{name}</strong>
            <EuiText size="xs" color="subdued">
              <p>{description}</p>
            </EuiText>
          </>
        ),
      })),
      {
        value: CUSTOM_TEMPLATE_ID,
        inputDisplay: startFromScratchLabel,
        'data-test-subj': `contextDreamingStartingPoint-${CUSTOM_TEMPLATE_ID}`,
        dropdownDisplay: (
          <>
            <strong>{startFromScratchLabel}</strong>
            <EuiText size="xs" color="subdued">
              <p>{startFromScratchDescription}</p>
            </EuiText>
          </>
        ),
      },
    ]}
    data-test-subj="contextDreamingStartingPoint"
  />
);
