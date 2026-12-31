/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButton, EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { EndpointUrl } from '@kbn/shared-components';
import { openWiredConnectionDetails } from '@kbn/cloud/connection_details';
import { useTelemetryId } from '../context';
import { useElasticsearchUrl } from '../hooks/use_elasticsearch_url';
import { ConnectionDetailsButton } from './connection_details_button';
import { endpointUrlItem } from './connection_details_styles';

export const ConnectionDetails = () => {
  const { url, isLoading } = useElasticsearchUrl();
  const getTelemetryId = useTelemetryId();

  return (
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
      {(isLoading || url) && (
        <EuiFlexItem grow={false} css={endpointUrlItem}>
          <EndpointUrl
            url={url}
            isLoading={isLoading}
            copyAriaLabel={i18n.translate(
              'xpack.elasticsearchHome.home.connectionDetails.copyUrlAriaLabel',
              { defaultMessage: 'Copy Elasticsearch URL' }
            )}
            copyTestSubj="elasticsearchHomeCopyEndpointUrl"
            copyTelemetryId={getTelemetryId('copyEndpointUrl')}
          />
        </EuiFlexItem>
      )}
      <EuiFlexItem grow={false}>
        <EuiButton
          color="text"
          iconType="plusCircle"
          size="s"
          onClick={() =>
            openWiredConnectionDetails({ props: { options: { defaultTabId: 'apiKeys' } } })
          }
          data-test-subj="elasticsearchHomeGenerateApiKeyButton"
          data-telemetry-id={getTelemetryId('connectionDetails-apiKeys')}
        >
          {i18n.translate('xpack.elasticsearchHome.home.connectionDetails.generateApiKey', {
            defaultMessage: 'Generate API key',
          })}
        </EuiButton>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <ConnectionDetailsButton data-test-subj="elasticsearchHomeConnectionDetailsButton" />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
