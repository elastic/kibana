/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiCodeBlock,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { CreateApiKeyButton } from '../../../components/create_api_key_button';
import { useTelemetryId } from '../../../context';
import { API_KEY_PLACEHOLDER } from '../../constants';

export const EnvFilePanel = ({ envSnippet }: { envSnippet: string }) => {
  const getTelemetryId = useTelemetryId();

  return (
    <EuiPanel color="subdued" paddingSize="m" data-test-subj="elasticsearchHomeSampleAppEnv">
      <EuiText size="s">
        <p>
          {i18n.translate('xpack.elasticsearchHome.sampleAppWizard.addEnvLinesDescription', {
            defaultMessage: 'Add these two lines to your .env file',
          })}
        </p>
      </EuiText>
      <EuiSpacer size="s" />
      <EuiCodeBlock
        language="bash"
        isCopyable
        fontSize="s"
        paddingSize="m"
        copyAriaLabel={i18n.translate('xpack.elasticsearchHome.sampleAppWizard.copyEnvAriaLabel', {
          defaultMessage: 'Copy environment variables',
        })}
      >
        {envSnippet}
      </EuiCodeBlock>
      <EuiSpacer size="m" />
      <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <CreateApiKeyButton
            size="s"
            data-test-subj="elasticsearchHomeSampleAppCreateApiKeyButton"
            telemetryId={getTelemetryId('sampleApp-createApiKey')}
          />
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiText size="s" color="subdued">
            <p>
              {i18n.translate('xpack.elasticsearchHome.sampleAppWizard.apiKeyNoteDescription', {
                defaultMessage:
                  'Replace {apiKey} with your own key. It is shown once, so copy it when you create it.',
                values: { apiKey: API_KEY_PLACEHOLDER },
              })}
            </p>
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
};
