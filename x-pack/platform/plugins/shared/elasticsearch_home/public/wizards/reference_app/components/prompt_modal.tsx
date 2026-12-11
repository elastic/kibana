/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiCodeBlock,
  EuiCopy,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiSpacer,
  EuiText,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useTelemetryId } from '../../../context';

interface ReferenceAppPromptModalProps {
  prompt: string;
  onClose: () => void;
}

export const ReferenceAppPromptModal = ({ prompt, onClose }: ReferenceAppPromptModalProps) => {
  const modalTitleId = useGeneratedHtmlId({ prefix: 'elasticsearchHomeReferenceAppPromptModal' });
  const getTelemetryId = useTelemetryId();
  const { euiTheme } = useEuiTheme();

  return (
    <EuiModal
      onClose={onClose}
      aria-labelledby={modalTitleId}
      maxWidth={euiTheme.base * 37.5}
      data-test-subj="elasticsearchHomeReferenceAppPromptModal"
    >
      <EuiModalHeader>
        <EuiModalHeaderTitle id={modalTitleId}>
          {i18n.translate('xpack.elasticsearchHome.referenceAppWizard.promptModal.title', {
            defaultMessage: 'Prompt your coding agent',
          })}
        </EuiModalHeaderTitle>
      </EuiModalHeader>
      <EuiModalBody>
        <EuiText size="s" color="subdued">
          <p>
            {i18n.translate('xpack.elasticsearchHome.referenceAppWizard.promptModal.description', {
              defaultMessage:
                'Paste this prompt into any coding agent to clone the reference app and walk through setup.',
            })}
          </p>
        </EuiText>
        <EuiSpacer size="m" />
        <EuiCodeBlock
          language="text"
          isCopyable
          paddingSize="m"
          data-test-subj="elasticsearchHomeReferenceAppPromptModalCode"
        >
          {prompt}
        </EuiCodeBlock>
      </EuiModalBody>
      <EuiModalFooter>
        <EuiButtonEmpty
          onClick={onClose}
          data-test-subj="elasticsearchHomeReferenceAppPromptModalCloseButton"
          data-telemetry-id={getTelemetryId('referenceApp-closePrompt')}
        >
          {i18n.translate(
            'xpack.elasticsearchHome.referenceAppWizard.promptModal.closeButtonLabel',
            {
              defaultMessage: 'Close',
            }
          )}
        </EuiButtonEmpty>
        <EuiCopy textToCopy={prompt}>
          {(copy) => (
            <EuiButton
              fill
              iconType="copy"
              onClick={copy}
              data-test-subj="elasticsearchHomeReferenceAppPromptModalCopyButton"
              data-telemetry-id={getTelemetryId('referenceApp-copyPrompt')}
            >
              {i18n.translate(
                'xpack.elasticsearchHome.referenceAppWizard.promptModal.copyButtonLabel',
                {
                  defaultMessage: 'Copy to clipboard',
                }
              )}
            </EuiButton>
          )}
        </EuiCopy>
      </EuiModalFooter>
    </EuiModal>
  );
};
