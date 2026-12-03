/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { createRoot } from 'react-dom/client';
import {
  EuiCodeBlock,
  EuiModal,
  EuiModalBody,
  EuiModalHeader,
  EuiModalHeaderTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';

const MAX_CAUSE_DEPTH = 5;

/** The stack of the error, followed by the stack of each nested cause */
const getStackTraceWithCauses = (error: Error): string => {
  const stacks: string[] = [];
  let current: unknown = error;
  for (let depth = 0; current instanceof Error && depth <= MAX_CAUSE_DEPTH; depth++) {
    const stack = current.stack ?? `${current.name}: ${current.message}`;
    stacks.push(stack);
    current = current.cause;
  }
  return stacks.join('\n\n');
};

const TITLE_ID = 'presentationPanelMessageStackTraceModalTitle';

/** Shows the stack trace of an error in a modal, without needing an overlay service. */
export const openStackTraceModal = (error: Error): void => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  const close = () => {
    root.unmount();
    container.remove();
  };

  root.render(
    <EuiModal
      onClose={close}
      aria-labelledby={TITLE_ID}
      data-test-subj="presentationPanelMessageStackTraceModal"
    >
      <EuiModalHeader>
        <EuiModalHeaderTitle id={TITLE_ID}>
          {i18n.translate('presentationPanelMessage.stackTraceModal.title', {
            defaultMessage: 'View details',
          })}
        </EuiModalHeaderTitle>
      </EuiModalHeader>
      <EuiModalBody>
        <EuiCodeBlock
          language="text"
          whiteSpace="pre"
          isCopyable
          overflowHeight={400}
          paddingSize="s"
          fontSize="s"
        >
          {getStackTraceWithCauses(error)}
        </EuiCodeBlock>
      </EuiModalBody>
    </EuiModal>
  );
};
