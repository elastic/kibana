/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense } from 'react';
import { EuiLoadingSpinner } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { Attachment } from '@kbn/agent-builder-common/attachments';
import type { AttachmentUIDefinition } from '@kbn/agent-builder-browser/attachments';
import type {
  CUSTOM_CONTENT_CONTEXT_ATTACHMENT_TYPE,
  CustomContentContextAttachmentData,
} from '../../common/panel_context_attachment';

const LazyRenderPanelContext = React.lazy(() =>
  import('./render_panel_context').then((module) => ({ default: module.RenderPanelContext }))
);

export const customContentContextAttachmentUiDefinition: AttachmentUIDefinition<
  Attachment<typeof CUSTOM_CONTENT_CONTEXT_ATTACHMENT_TYPE, CustomContentContextAttachmentData>
> = {
  getLabel: (attachment) =>
    attachment.data.panel_title ||
    i18n.translate('xpack.customContent.agentRefine.contextAttachmentLabel', {
      defaultMessage: 'Custom panel',
    }),
  getIcon: () => 'sparkles',
  renderInlineContent: ({ attachment }) => (
    <Suspense fallback={<EuiLoadingSpinner />}>
      <LazyRenderPanelContext data={attachment.data} />
    </Suspense>
  ),
};
