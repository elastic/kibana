/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { ApiKeySplitButton } from '../../../components/api_key_split_button';
import { useElasticsearchUrl } from '../../../hooks/use_elasticsearch_url';
import { API_KEY_PLACEHOLDER, URL_PLACEHOLDER } from '../../../utils/code_snippets';
import { REFERENCE_APP_REPO_URL } from '../constants';
import { Commands } from './commands';

export const SetUpProject = ({ telemetryPrefix }: { telemetryPrefix: string }) => {
  const { url } = useElasticsearchUrl();
  const envVariables = [
    `ELASTICSEARCH_URL=${url ?? URL_PLACEHOLDER}`,
    `ELASTICSEARCH_API_KEY=${API_KEY_PLACEHOLDER}`,
  ].join('\n');

  return (
    <EuiFlexGroup direction="column" gutterSize="l">
      <EuiFlexItem>
        <Commands
          description={i18n.translate(
            'xpack.elasticsearchHome.referenceAppWizard.cloneDescription',
            {
              defaultMessage: 'Clone the repository.',
            }
          )}
          testSubj="elasticsearchHomeReferenceAppCloneCommands"
        >
          {[`git clone ${REFERENCE_APP_REPO_URL}`, 'cd search-reference'].join('\n')}
        </Commands>
      </EuiFlexItem>
      <EuiFlexItem>
        <Commands
          description={i18n.translate(
            'xpack.elasticsearchHome.referenceAppWizard.envFileDescription',
            {
              defaultMessage:
                'Add your Elasticsearch credentials to a .env file in the repository root. See .env.example for optional settings.',
            }
          )}
          copyAriaLabel={i18n.translate(
            'xpack.elasticsearchHome.referenceAppWizard.copyEnvAriaLabel',
            { defaultMessage: 'Copy environment variables' }
          )}
          testSubj="elasticsearchHomeReferenceAppEnv"
        >
          {envVariables}
        </Commands>
        <EuiSpacer size="s" />

        <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false} wrap>
          <EuiFlexItem grow={false}>
            <ApiKeySplitButton telemetryPrefix={telemetryPrefix} size="s" />
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlexItem>
      <EuiFlexItem>
        <Commands
          description={i18n.translate(
            'xpack.elasticsearchHome.referenceAppWizard.precheckDescription',
            {
              defaultMessage:
                'Confirm the key connects and has the privileges and inference endpoints the demos need.',
            }
          )}
          testSubj="elasticsearchHomeReferenceAppPrecheckCommand"
        >
          {'npm install && npm run precheck'}
        </Commands>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
