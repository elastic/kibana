/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense } from 'react';
import { EuiLoadingSpinner, EuiModal, EuiModalBody } from '@elastic/eui';
import type { AttachChatModalProps } from './attach_chat_modal';
import * as i18n from './translations';

const AttachChatModalInner = React.lazy(async () => {
  const { AttachChatModal } = await import('./attach_chat_modal');
  return { default: AttachChatModal };
});

/**
 * Lazy entry point for the attach-chat modal so it stays out of the initial Case View chunk.
 */
export const AttachChatModalLazy: React.FC<AttachChatModalProps> = (props) => (
  <Suspense
    fallback={
      <EuiModal
        onClose={props.onClose}
        aria-label={i18n.ATTACH_MODAL_TITLE}
        data-test-subj="cases-attach-chat-modal-loading"
      >
        <EuiModalBody>
          <EuiLoadingSpinner size="l" />
        </EuiModalBody>
      </EuiModal>
    }
  >
    <AttachChatModalInner {...props} />
  </Suspense>
);

AttachChatModalLazy.displayName = 'AttachChatModalLazy';
