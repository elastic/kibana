/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense, lazy } from 'react';
import { EuiLoadingSpinner } from '@elastic/eui';
import type { DocLinksStart } from '@kbn/core/public';
import type { Attachment } from '@kbn/agent-builder-common/attachments';
import {
  ActionButtonType,
  type AttachmentServiceStartContract,
  type AttachmentUIDefinition,
} from '@kbn/agent-builder-browser/attachments';
import { SecurityAgentBuilderAttachments } from '../../../../common/constants';
import type { SecurityCanvasEmbeddedBundle } from '../../components/security_redux_embedded_provider';
import * as i18n from './translations';

const LazyInline = lazy(() =>
  import(/* webpackChunkName: "security_create_rule_migration_inline" */ './lazy_inline').then(
    (m) => ({ default: m.CreateRuleMigrationInline })
  )
);
const LazyCanvas = lazy(() =>
  import(/* webpackChunkName: "security_create_rule_migration_canvas" */ './lazy_canvas').then(
    (m) => ({ default: m.CreateRuleMigrationCanvas })
  )
);

export type CreateRuleMigrationAttachment = Attachment<
  SecurityAgentBuilderAttachments.createRuleMigration,
  { migration_id?: string; migration_name?: string; vendor?: string }
>;

interface CreateRuleMigrationAttachmentDeps {
  docLinks: DocLinksStart;
  resolveSecurityCanvasContext: () => Promise<SecurityCanvasEmbeddedBundle>;
}

export const createCreateRuleMigrationAttachmentDefinition = ({
  docLinks,
  resolveSecurityCanvasContext,
}: CreateRuleMigrationAttachmentDeps): AttachmentUIDefinition<CreateRuleMigrationAttachment> => ({
  getLabel: () => i18n.CARD_LABEL,
  getIcon: () => 'productAgent',
  renderInlineContent: ({ attachment }) => (
    <Suspense fallback={<EuiLoadingSpinner size="m" />}>
      <LazyInline docLinks={docLinks} migrationId={attachment.origin} />
    </Suspense>
  ),
  renderCanvasContent: (
    { attachment },
    { registerActionButtons, updateOrigin, closeCanvas, sendMessage }
  ) => (
    <Suspense fallback={<EuiLoadingSpinner size="l" />}>
      <LazyCanvas
        resolveSecurityCanvasContext={resolveSecurityCanvasContext}
        migrationId={attachment.origin}
        callbacks={{ registerActionButtons, updateOrigin, closeCanvas, sendMessage }}
      />
    </Suspense>
  ),
  getActionButtons: ({ attachment, openCanvas }) =>
    openCanvas
      ? [
          {
            label: attachment.origin ? i18n.CONTINUE_SETUP : i18n.CREATE_MIGRATION,
            icon: 'plusInCircle',
            type: ActionButtonType.PRIMARY,
            color: 'primary',
            handler: openCanvas,
          },
        ]
      : [],
});

export const registerCreateRuleMigrationAttachment = ({
  attachments,
  ...deps
}: CreateRuleMigrationAttachmentDeps & { attachments: AttachmentServiceStartContract }): void => {
  attachments.addAttachmentType<CreateRuleMigrationAttachment>(
    SecurityAgentBuilderAttachments.createRuleMigration,
    createCreateRuleMigrationAttachmentDefinition(deps)
  );
};
