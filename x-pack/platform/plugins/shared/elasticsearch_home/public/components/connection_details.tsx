/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButton,
  EuiButtonIcon,
  EuiCopy,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { EndpointUrl } from '@kbn/shared-components';
import { openWiredConnectionDetails } from '@kbn/cloud/connection_details';
import { useTelemetryId } from '../context';
import { useElasticsearchUrl } from '../hooks/use_elasticsearch_url';
import {
  connectionDetailsPanel,
  endpointUrlFieldItem,
  endpointUrlItem,
} from './connection_details_styles';

const GenerateApiKeyButton = ({
  testSubj,
  telemetryId,
}: {
  testSubj: string;
  telemetryId: string;
}) => (
  <EuiButton
    color="text"
    iconType="plusCircle"
    size="s"
    onClick={() => openWiredConnectionDetails({ props: { options: { defaultTabId: 'apiKeys' } } })}
    data-test-subj={testSubj}
    data-telemetry-id={telemetryId}
  >
    {i18n.translate('xpack.elasticsearchHome.home.connectionDetails.generateApiKey', {
      defaultMessage: 'Generate API key',
    })}
  </EuiButton>
);

export const ConnectionDetails = () => {
  const { url, isLoading } = useElasticsearchUrl();
  const getTelemetryId = useTelemetryId();

  const copyAriaLabel = i18n.translate(
    'xpack.elasticsearchHome.home.connectionDetails.copyUrlAriaLabel',
    { defaultMessage: 'Copy Elasticsearch URL' }
  );
  const connectionDetailsAriaLabel = i18n.translate(
    'xpack.elasticsearchHome.home.connectionDetails.ariaLabel',
    {
      defaultMessage: 'Show connection details for connecting to the Elasticsearch API',
    }
  );

  return (
    <EuiPanel
      paddingSize="xs"
      hasBorder={false}
      color="subdued"
      borderRadius="m"
      css={connectionDetailsPanel}
    >
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
        {(isLoading || url) && (
          <EuiFlexItem grow={false} css={endpointUrlFieldItem}>
            <EuiFieldText
              compressed
              fullWidth
              isLoading={isLoading}
              value={url ?? ''}
              // Display only. A no-op keeps the default field background.
              onChange={() => undefined}
              aria-label={i18n.translate(
                'xpack.elasticsearchHome.home.connectionDetails.endpointUrlAriaLabel',
                { defaultMessage: 'Elasticsearch URL' }
              )}
              data-test-subj="elasticsearchHomeEndpointUrlField"
              prepend={
                <EuiToolTip
                  content={i18n.translate(
                    'xpack.elasticsearchHome.home.connectionDetails.tooltip',
                    {
                      defaultMessage: 'Connection details',
                    }
                  )}
                >
                  <EuiButtonIcon
                    iconType="plugs"
                    color="text"
                    onClick={() => openWiredConnectionDetails()}
                    data-test-subj="elasticsearchHomeEndpointUrlConnectionDetailsButton"
                    data-telemetry-id={getTelemetryId('endpointUrlField-connectionDetails')}
                    aria-label={connectionDetailsAriaLabel}
                  />
                </EuiToolTip>
              }
              append={
                <EuiCopy textToCopy={url || ''}>
                  {(copy) => (
                    <EuiToolTip
                      content={i18n.translate(
                        'xpack.elasticsearchHome.home.connectionDetails.copyUrlTooltip',
                        { defaultMessage: 'Copy' }
                      )}
                      disableScreenReaderOutput
                    >
                      <EuiButtonIcon
                        iconType="copy"
                        color="text"
                        onClick={copy}
                        aria-label={copyAriaLabel}
                        data-test-subj="elasticsearchHomeEndpointUrlCopyButton"
                        data-telemetry-id={getTelemetryId('endpointUrlField-copy')}
                      />
                    </EuiToolTip>
                  )}
                </EuiCopy>
              }
            />
          </EuiFlexItem>
        )}
        <EuiFlexItem grow={false}>
          <GenerateApiKeyButton
            testSubj="elasticsearchHomeEndpointUrlGenerateApiKeyButton"
            telemetryId={getTelemetryId('endpointUrlField-apiKeys')}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
};
