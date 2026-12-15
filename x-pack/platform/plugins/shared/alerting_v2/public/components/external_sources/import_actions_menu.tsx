/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonIcon, EuiCopy } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

const COPY_WEBHOOK_URL_LABEL = i18n.translate(
  'xpack.alertingV2.imports.list.action.copyWebhookUrl',
  { defaultMessage: 'Copy webhook URL' }
);

interface ImportActionsMenuProps {
  importId: string;
  webhookUrl: string;
}

/** Copies the webhook URL that external systems post events to. */
export const ImportActionsMenu = ({ importId, webhookUrl }: ImportActionsMenuProps) => (
  <EuiCopy
    textToCopy={webhookUrl}
    beforeMessage={COPY_WEBHOOK_URL_LABEL}
    afterMessage={i18n.translate('xpack.alertingV2.imports.list.action.webhookUrlCopied', {
      defaultMessage: 'Webhook URL copied',
    })}
  >
    {(copy) => (
      <EuiButtonIcon
        iconType="copy"
        color="text"
        aria-label={COPY_WEBHOOK_URL_LABEL}
        onClick={copy}
        data-test-subj={`importCopyWebhookUrlAction-${importId}`}
      />
    )}
  </EuiCopy>
);
