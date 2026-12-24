/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButtonEmpty,
  EuiCheckbox,
  EuiFormRow,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiSpacer,
  EuiTextArea,
  useGeneratedHtmlId,
} from '@elastic/eui';
import React, { useState } from 'react';
import { i18n } from '@kbn/i18n';
import { AiButton } from '@kbn/shared-ux-ai-components';

export interface SectionAiPromptRequest {
  readonly prompt: string;
  /** Whether the prompt also becomes the section's description. */
  readonly saveAsDescription: boolean;
}

interface SectionAiPromptModalProps {
  /** The section the agent will fill. */
  readonly sectionName: string;
  readonly onCancel: () => void;
  readonly onSubmit: (request: SectionAiPromptRequest) => void;
}

/** Asks what an empty section without a description should do, before handing it to the agent. */
export const SectionAiPromptModal: React.FC<SectionAiPromptModalProps> = ({
  sectionName,
  onCancel,
  onSubmit,
}) => {
  const titleId = useGeneratedHtmlId();
  const [prompt, setPrompt] = useState('');
  const [saveAsDescription, setSaveAsDescription] = useState(true);
  const trimmed = prompt.trim();

  return (
    <EuiModal
      onClose={onCancel}
      aria-labelledby={titleId}
      data-test-subj="workflowSectionAiPromptModal"
    >
      <EuiModalHeader>
        <EuiModalHeaderTitle id={titleId}>
          {i18n.translate('workflows.sectionAiPrompt.title', {
            defaultMessage: 'Create the steps of {sectionName} with AI',
            values: { sectionName },
          })}
        </EuiModalHeaderTitle>
      </EuiModalHeader>
      <EuiModalBody>
        <EuiFormRow
          label={i18n.translate('workflows.sectionAiPrompt.promptLabel', {
            defaultMessage: 'What should this section do?',
          })}
          helpText={i18n.translate('workflows.sectionAiPrompt.promptHelp', {
            defaultMessage:
              'Name the steps, the data they use and the order, if you know them. The more specific, the closer the result.',
          })}
          fullWidth
        >
          <EuiTextArea
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            rows={5}
            autoFocus
            fullWidth
            data-test-subj="workflowSectionAiPromptInput"
          />
        </EuiFormRow>
        <EuiSpacer size="m" />
        <EuiCheckbox
          id={`${titleId}-save`}
          label={i18n.translate('workflows.sectionAiPrompt.saveAsDescription', {
            defaultMessage: 'Save as the description of the section',
          })}
          checked={saveAsDescription}
          onChange={(event) => setSaveAsDescription(event.target.checked)}
          data-test-subj="workflowSectionAiPromptSaveAsDescription"
        />
      </EuiModalBody>
      <EuiModalFooter>
        <EuiButtonEmpty onClick={onCancel} data-test-subj="workflowSectionAiPromptCancel">
          {i18n.translate('workflows.sectionAiPrompt.cancel', { defaultMessage: 'Cancel' })}
        </EuiButtonEmpty>
        <AiButton
          iconType="productAgent"
          isDisabled={trimmed === ''}
          onClick={() => onSubmit({ prompt: trimmed, saveAsDescription })}
          data-test-subj="workflowSectionAiPromptSubmit"
        >
          {i18n.translate('workflows.sectionAiPrompt.submit', { defaultMessage: 'Create with AI' })}
        </AiButton>
      </EuiModalFooter>
    </EuiModal>
  );
};
