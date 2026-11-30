/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiCode, EuiCodeBlock, EuiSpacer, EuiText, EuiTitle } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { i18n } from '@kbn/i18n';

export const API_KEY_HELP_BUTTON_LABEL = i18n.translate(
  'xpack.nightshift.sandboxConnector.apiKeyHelp.buttonLabel',
  { defaultMessage: 'How to create an API key' }
);

export const CREATE_API_KEY_SNIPPET = `POST /_security/api_key
{
  "name": "elasticsearch-connector-read-only",
  "role_descriptors": {
    "elasticsearch_read_only": {
      "cluster": [],
      "indices": [
        {
          "names": ["logs-*", "metrics-*", "traces-*"],
          "privileges": ["read", "view_index_metadata"],
          "allow_restricted_indices": false
        }
      ]
    }
  }
}`;

export function ApiKeyHelp(): React.ReactElement {
  return (
    <div data-test-subj="nightshiftApiKeyHelp">
      <EuiTitle size="m">
        <h2>
          <FormattedMessage
            id="xpack.nightshift.sandboxConnector.apiKeyHelp.title"
            defaultMessage="Create an Elasticsearch API key"
          />
        </h2>
      </EuiTitle>
      <EuiSpacer size="m" />
      <EuiText size="s">
        <p>
          <FormattedMessage
            id="xpack.nightshift.sandboxConnector.apiKeyHelp.intro"
            defaultMessage="Run this command in Kibana Dev Tools on the target Elasticsearch cluster to create a read-only API key with {read} and {viewIndexMetadata} privileges on {logs}, {metrics}, and {traces}."
            values={{
              read: <EuiCode>read</EuiCode>,
              viewIndexMetadata: <EuiCode>view_index_metadata</EuiCode>,
              logs: <EuiCode>logs-*</EuiCode>,
              metrics: <EuiCode>metrics-*</EuiCode>,
              traces: <EuiCode>traces-*</EuiCode>,
            }}
          />
        </p>
      </EuiText>
      <EuiSpacer size="m" />
      <EuiCodeBlock
        language="json"
        isCopyable
        paddingSize="m"
        data-test-subj="nightshiftApiKeyHelpSnippet"
      >
        {CREATE_API_KEY_SNIPPET}
      </EuiCodeBlock>
      <EuiSpacer size="m" />
      <EuiText size="s">
        <p>
          <FormattedMessage
            id="xpack.nightshift.sandboxConnector.apiKeyHelp.outro"
            defaultMessage="Copy the {encoded} value from the response and paste it into the {apiKey} field. Adjust the index patterns in {names} if your data lives in other indices."
            values={{
              encoded: <EuiCode>encoded</EuiCode>,
              apiKey: <strong>API Key</strong>,
              names: <EuiCode>names</EuiCode>,
            }}
          />
        </p>
      </EuiText>
    </div>
  );
}
