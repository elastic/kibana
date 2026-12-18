/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense } from 'react';
import { EuiLoadingSpinner } from '@elastic/eui';
import type { CommonAttachmentListViewProps } from '../../../client/attachment_framework/types';

const ChatAttachmentsTableLazy = React.lazy(async () => {
  const { ChatAttachmentsTable } = await import('./chat_attachments_table');
  return { default: ChatAttachmentsTable };
});

export const ChatAttachmentsTab: React.FC<CommonAttachmentListViewProps> = (props) => (
  <Suspense fallback={<EuiLoadingSpinner size="m" />}>
    <ChatAttachmentsTableLazy {...props} />
  </Suspense>
);

ChatAttachmentsTab.displayName = 'ChatAttachmentsTab';
