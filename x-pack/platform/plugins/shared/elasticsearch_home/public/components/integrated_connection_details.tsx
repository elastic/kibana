/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSplitButton,
  useEuiTheme,
} from '@elastic/eui';
import { openWiredConnectionDetails } from '@kbn/cloud/connection_details';
import { i18n } from '@kbn/i18n';
import { EndpointUrl } from '@kbn/shared-components';
import { useHomeServices, useTelemetryId } from '../context';
import { useElasticsearchUrl } from '../hooks/use_elasticsearch_url';
import { endpointUrlFieldItem, endpointUrlPanel } from './integrated_connection_details_styles';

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
        {i18n.translate('xpack.elasticsearchHome.integratedHome.connectionDetails.generateApiKey', {
          defaultMessage: 'Generate API key',
        })}
      </EuiSplitButton.ActionPrimary>
      <EuiSplitButton.ActionSecondary
        iconType="chevronSingleDown"
        aria-label={i18n.translate(
          'xpack.elasticsearchHome.integratedHome.connectionDetails.generateApiKeyOptionsAriaLabel',
          { defaultMessage: 'More API key options' }
        )}
        data-test-subj="elasticsearchHomeGenerateApiKeyOptionsButton"
        data-telemetry-id={getTelemetryId('connectionDetails-apiKeysOptions')}
        onClick={() => setIsPopoverOpen((open) => !open)}
        popoverProps={{
          isOpen: isPopoverOpen,
          closePopover,
          anchorPosition: 'downRight',
          panelPaddingSize: 'none',
          'aria-label': i18n.translate(
            'xpack.elasticsearchHome.integratedHome.connectionDetails.apiKeyOptionsMenuAriaLabel',
            { defaultMessage: 'API key options' }
          ),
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
                        {i18n.translate(
                          'xpack.elasticsearchHome.integratedHome.connectionDetails.manageApiKeysButtonLabel',
                          { defaultMessage: 'Manage API keys' }
                        )}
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
                  {i18n.translate(
                    'xpack.elasticsearchHome.integratedHome.connectionDetails.tooltip',
                    { defaultMessage: 'Connection details' }
                  )}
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
  const theme = useEuiTheme();

  return (
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
      {(isLoading || url) && (
        <EuiFlexItem grow={false} css={endpointUrlFieldItem}>
          <EndpointUrl
            url={url}
            isLoading={isLoading}
            copyAriaLabel={i18n.translate(
              'xpack.elasticsearchHome.integratedHome.connectionDetails.copyUrlAriaLabel',
              { defaultMessage: 'Copy Elasticsearch URL' }
            )}
            copyTestSubj="elasticsearchHomeEndpointUrlCopyButton"
            copyTelemetryId={getTelemetryId('copyEndpointUrl')}
            panelProps={{
              hasBorder: false,
              borderRadius: 'none',
              paddingSize: 's',
              css: endpointUrlPanel(theme),
            }}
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
  );
};
