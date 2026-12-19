/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButtonIcon,
  EuiCopy,
  EuiFieldText,
  EuiFormRow,
  EuiSpacer,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import React from 'react';

const COPY_WEBHOOK_URL_LABEL = i18n.translate(
  'xpack.alertingV2.externalSources.credentials.copyWebhookUrl',
  { defaultMessage: 'Copy webhook URL' }
);

interface ExternalSourceCredentialsProps {
  webhookUrl: string;
}

/** The connection details of a connected external source, for setting up the source system. */
export const ExternalSourceCredentials = ({ webhookUrl }: ExternalSourceCredentialsProps) => (
  <div data-test-subj="externalSourceCredentials">
    <EuiTitle size="xs">
      <h3>
        <FormattedMessage
          id="xpack.alertingV2.externalSources.credentials.title"
          defaultMessage="Credentials"
        />
      </h3>
    </EuiTitle>
    <EuiSpacer size="s" />
    <EuiFormRow
      label={i18n.translate('xpack.alertingV2.externalSources.credentials.webhookUrl', {
        defaultMessage: 'Webhook URL',
      })}
      helpText={i18n.translate('xpack.alertingV2.externalSources.credentials.webhookUrl.help', {
        defaultMessage: 'Paste this URL into the webhook settings of the source system.',
      })}
      fullWidth
    >
      <EuiFieldText
        fullWidth
        readOnly
        value={webhookUrl}
        data-test-subj="externalSourceWebhookUrl"
        append={
          <EuiCopy textToCopy={webhookUrl}>
            {(copy) => (
              <EuiToolTip content={COPY_WEBHOOK_URL_LABEL} disableScreenReaderOutput>
                <EuiButtonIcon
                  iconType="copy"
                  onClick={copy}
                  aria-label={COPY_WEBHOOK_URL_LABEL}
                  data-test-subj="externalSourceCopyWebhookUrlButton"
                />
              </EuiToolTip>
            )}
          </EuiCopy>
        }
      />
    </EuiFormRow>
  </div>
);
