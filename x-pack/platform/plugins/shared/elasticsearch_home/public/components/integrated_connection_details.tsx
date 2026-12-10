/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiButtonIcon,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiCopy,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSplitButton,
  EuiToolTip,
} from '@elastic/eui';
import { openWiredConnectionDetails } from '@kbn/cloud/connection_details';
import { useHomeServices, useTelemetryId } from '../context';
import { useElasticsearchUrl } from '../hooks/use_elasticsearch_url';
import {
  apiKeyOptionsMenuAriaLabel,
  connectionDetailsTooltip,
  copyUrlAriaLabel,
  copyUrlTooltip,
  endpointUrlAriaLabel,
  generateApiKeyLabel,
  generateApiKeyOptionsAriaLabel,
  manageApiKeysLabel,
} from './connection_details_messages';
import {
  connectionDetailsPanel,
  endpointUrlFieldItem,
} from './integrated_connection_details_styles';

const API_KEYS_NAV_LINK_ID = 'management:api_keys';

const GenerateApiKeyButton = ({
  testSubj,
  telemetryId,
}: {
  testSubj: string;
  telemetryId: string;
}) => {
  const { application, chrome } = useHomeServices();
  const getTelemetryId = useTelemetryId();
  const [isPopoverOpen, setIsPopoverOpen] = useState(false);
  const closePopover = () => setIsPopoverOpen(false);
  // This link is registered only for users who can open API key management.
  const canManageApiKeys = chrome.navLinks.has(API_KEYS_NAV_LINK_ID);

  const openConnectionDetails = (defaultTabId: 'apiKeys' | 'endpoints') => {
    closePopover();
    openWiredConnectionDetails({ props: { options: { defaultTabId } } });
  };

  return (
    <EuiSplitButton color="text" size="m">
      <EuiSplitButton.ActionPrimary
        data-test-subj={testSubj}
        data-telemetry-id={telemetryId}
        iconType="key"
        onClick={() => openConnectionDetails('apiKeys')}
      >
        {generateApiKeyLabel}
      </EuiSplitButton.ActionPrimary>
      <EuiSplitButton.ActionSecondary
        iconType="chevronSingleDown"
        aria-label={generateApiKeyOptionsAriaLabel}
        data-test-subj="elasticsearchHomeGenerateApiKeyOptionsButton"
        data-telemetry-id={getTelemetryId('connectionDetails-apiKeysOptions')}
        onClick={() => setIsPopoverOpen((open) => !open)}
        popoverProps={{
          isOpen: isPopoverOpen,
          closePopover,
          anchorPosition: 'downRight',
          panelPaddingSize: 'none',
          'aria-label': apiKeyOptionsMenuAriaLabel,
          children: (
            <EuiContextMenuPanel
              items={[
                ...(canManageApiKeys
                  ? [
                      <EuiContextMenuItem
                        key="manageApiKeys"
                        icon="key"
                        data-test-subj="elasticsearchHomeManageApiKeysMenuItem"
                        data-telemetry-id={getTelemetryId('connectionDetails-manageApiKeys')}
                        onClick={() => {
                          closePopover();
                          application.navigateToApp('management', { path: '/security/api_keys' });
                        }}
                      >
                        {manageApiKeysLabel}
                      </EuiContextMenuItem>,
                    ]
                  : []),
                <EuiContextMenuItem
                  key="connectionDetails"
                  icon="plugs"
                  data-test-subj="elasticsearchHomeConnectionDetailsMenuItem"
                  data-telemetry-id={getTelemetryId('connectionDetails-endpoints')}
                  onClick={() => openConnectionDetails('endpoints')}
                >
                  {connectionDetailsTooltip}
                </EuiContextMenuItem>,
              ]}
            />
          ),
        }}
      />
    </EuiSplitButton>
  );
};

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
              // readOnly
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
      </EuiFlexGroup>
    </EuiPanel>
  );
};
