/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiButton, EuiFlexGroup, EuiFlexItem, EuiSkeletonText, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import React from 'react';
import type { DreamingTemplateSummary } from '../../../../common/dreaming_templates';
import { CUSTOM_TEMPLATE_ID } from './use_dreaming_setup_draft';

const customLabel = i18n.translate('xpack.contextEngine.dreamingTemplate.custom', {
  defaultMessage: 'Custom',
});

interface PillProps {
  label: string;
  isSelected: boolean;
  isDisabled: boolean;
  iconType?: string;
  onClick: () => void;
  'data-test-subj': string;
}

const Pill = ({
  label,
  isSelected,
  isDisabled,
  iconType,
  onClick,
  'data-test-subj': dataTestSubj,
}: PillProps) => {
  const { euiTheme } = useEuiTheme();
  return (
    <EuiButton
      size="s"
      css={css`
        border-radius: ${euiTheme.size.xl};
      `}
      color={isSelected ? 'primary' : 'text'}
      iconType={isSelected ? 'check' : iconType}
      isSelected={isSelected}
      isDisabled={isDisabled}
      onClick={onClick}
      data-test-subj={dataTestSubj}
    >
      {label}
    </EuiButton>
  );
};

export interface DreamingTemplatePickerProps {
  ariaLabel: string;
  templates: DreamingTemplateSummary[];
  selectedId: string | undefined;
  isLoading: boolean;
  isDisabled?: boolean;
  onSelect: (id: string) => void;
}

export const DreamingTemplatePicker = ({
  ariaLabel,
  templates,
  selectedId,
  isLoading,
  isDisabled = false,
  onSelect,
}: DreamingTemplatePickerProps) => {
  const isCustom = selectedId === CUSTOM_TEMPLATE_ID;

  if (isLoading) {
    return <EuiSkeletonText lines={2} data-test-subj="contextDreamingTemplatesLoading" />;
  }

  return (
    <EuiFlexGroup gutterSize="s" wrap responsive={false} role="group" aria-label={ariaLabel}>
      {templates.map(({ id, name }) => (
        <EuiFlexItem grow={false} key={id}>
          <Pill
            label={name}
            isSelected={id === selectedId}
            isDisabled={isDisabled}
            onClick={() => onSelect(id)}
            data-test-subj={`contextDreamingTemplateOption-${id}`}
          />
        </EuiFlexItem>
      ))}
      <EuiFlexItem grow={false}>
        <Pill
          label={customLabel}
          iconType="plus"
          isSelected={isCustom}
          isDisabled={isDisabled}
          onClick={() => onSelect(CUSTOM_TEMPLATE_ID)}
          data-test-subj={`contextDreamingTemplateOption-${CUSTOM_TEMPLATE_ID}`}
        />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
