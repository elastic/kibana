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
  EuiToolTip,
} from '@elastic/eui';
import { openWiredConnectionDetails } from '@kbn/cloud/connection_details';
import { useTelemetryId } from '../context';
import { useElasticsearchUrl } from '../hooks/use_elasticsearch_url';
import {
  connectionDetailsAriaLabel,
  connectionDetailsTooltip,
  copyUrlAriaLabel,
  copyUrlTooltip,
  endpointUrlAriaLabel,
  generateApiKeyLabel,
} from './connection_details_messages';
import {
  connectionDetailsPanel,
  endpointUrlFieldItem,
} from './integrated_connection_details_styles';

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
    size="m"
    onClick={() => openWiredConnectionDetails({ props: { options: { defaultTabId: 'apiKeys' } } })}
    data-test-subj={testSubj}
    data-telemetry-id={telemetryId}
  >
    {generateApiKeyLabel}
  </EuiButton>
);

export const IntegratedConnectionDetails = () => {
  const { url, isLoading } = useElasticsearchUrl();
  const getTelemetryId = useTelemetryId();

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
              fullWidth
              isLoading={isLoading}
              value={url ?? ''}
              readOnly
              // Display only. A no-op keeps the default field background.
              onChange={() => undefined}
              aria-label={endpointUrlAriaLabel}
              data-test-subj="elasticsearchHomeEndpointUrlField"
              append={
                <EuiCopy textToCopy={url || ''}>
                  {(copy) => (
                    <EuiToolTip content={copyUrlTooltip} disableScreenReaderOutput>
                      <EuiButtonIcon
                        iconType="copy"
                        color="text"
                        onClick={copy}
                        isDisabled={!url}
                        aria-label={copyUrlAriaLabel}
                        data-test-subj="elasticsearchHomeEndpointUrlCopyButton"
                        data-telemetry-id={getTelemetryId('copyEndpointUrl')}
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
            telemetryId={getTelemetryId('connectionDetails-apiKeys')}
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiToolTip content={connectionDetailsTooltip}>
            <EuiButtonIcon
              iconType="plugs"
              color="text"
              display="empty"
              size="m"
              onClick={() => openWiredConnectionDetails()}
              data-test-subj="elasticsearchHomeEndpointUrlConnectionDetailsButton"
              data-telemetry-id={getTelemetryId('connectionDetails')}
              aria-label={connectionDetailsAriaLabel}
            />
          </EuiToolTip>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
};
