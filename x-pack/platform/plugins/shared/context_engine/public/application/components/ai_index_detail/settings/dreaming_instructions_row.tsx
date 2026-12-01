/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiTextArea } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { SettingsRow } from './settings_row';

interface DreamingInstructionsRowProps {
  value: string;
  onChange: (next: string) => void;
  isDisabled?: boolean;
}

/** The settings row with what dreaming is told about the AI index. */
export const DreamingInstructionsRow = ({
  value,
  onChange,
  isDisabled = false,
}: DreamingInstructionsRowProps) => (
  <SettingsRow
    title={i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.instructionsLabel', {
      defaultMessage: 'Instructions',
    })}
    description={i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.instructionsHelp', {
      defaultMessage:
        'What dreaming is told about this AI index: what it holds, who uses it, and what to record or skip.',
    })}
  >
    <EuiTextArea
      fullWidth
      rows={6}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      disabled={isDisabled}
      aria-label={i18n.translate(
        'xpack.contextEngine.aiIndexDetail.dreaming.instructionsAriaLabel',
        { defaultMessage: 'Dreaming instructions' }
      )}
      data-test-subj="contextAiIndexDreamingInstructions"
    />
  </SettingsRow>
);
