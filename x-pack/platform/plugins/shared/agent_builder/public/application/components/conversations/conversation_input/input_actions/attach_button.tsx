/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useRef } from 'react';
import { EuiButtonIcon, EuiToolTip } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

const attachButtonLabel = i18n.translate(
  'xpack.agentBuilder.conversationInput.inputActions.attachButtonLabel',
  { defaultMessage: 'Attach files' }
);

/** Opens the file picker and passes on the files the user picks. */
export const AttachButton: React.FC<{
  accept: string;
  isDisabled: boolean;
  onFilesSelected: (files: File[]) => void;
}> = ({ accept, isDisabled, onFilesSelected }) => {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <>
      <EuiToolTip content={attachButtonLabel} disableScreenReaderOutput>
        <EuiButtonIcon
          iconType="plus"
          color="text"
          size="s"
          aria-label={attachButtonLabel}
          data-test-subj="agentBuilderConversationInputAttachButton"
          // Keeps the focus in the editor, so the files are attached at the caret
          onMouseDown={(event: React.MouseEvent) => event.preventDefault()}
          isDisabled={isDisabled}
          onClick={() => inputRef.current?.click()}
        />
      </EuiToolTip>
      <input
        ref={inputRef}
        type="file"
        multiple
        hidden
        accept={accept}
        tabIndex={-1}
        aria-hidden="true"
        data-test-subj="agentBuilderConversationInputAttachInput"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          // Lets the user pick the same file again after removing it
          event.target.value = '';
          if (files.length > 0) onFilesSelected(files);
        }}
      />
    </>
  );
};
