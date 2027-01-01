/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiContextMenuItem, EuiContextMenuPanel, EuiCopy, EuiSplitButton } from '@elastic/eui';
import type { EuiSplitButtonProps } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { openWiredConnectionDetails } from '@kbn/cloud/connection_details';
import { useHomeServices } from '../context';

interface ApiKeySplitButtonProps {
  apiKey?: string | null;
  isLoading?: boolean;
  size?: EuiSplitButtonProps['size'];
  telemetryPrefix: string;
}

export const ApiKeySplitButton = ({
  apiKey,
  isLoading = false,
  size = 'm',
  telemetryPrefix,
}: ApiKeySplitButtonProps) => {
  const { application, chrome } = useHomeServices();
  const [isPopoverOpen, setIsPopoverOpen] = useState(false);

  const canManageApiKeys = chrome.navLinks.has('management:api_keys');

  const openConnectionDetails = (tabId: 'apiKeys' | 'endpoints') => {
    setIsPopoverOpen(false);
    openWiredConnectionDetails({ props: { options: { defaultTabId: tabId } } });
  };

  const optionsMenu = (
    <EuiContextMenuPanel
      items={[
        ...(canManageApiKeys
          ? [
              <EuiContextMenuItem
                key="manageApiKeys"
                icon="key"
                onClick={() => {
                  setIsPopoverOpen(false);
                  application.navigateToApp('management', { path: 'security/api_keys' });
                }}
                data-test-subj="elasticsearchHomeManageApiKeys"
                data-telemetry-id={`${telemetryPrefix}-manageApiKeys-popoverItem`}
              >
                {i18n.translate('xpack.elasticsearchHome.apiKeySplitButton.manageApiKeys', {
                  defaultMessage: 'Manage API keys',
                })}
              </EuiContextMenuItem>,
            ]
          : []),
        <EuiContextMenuItem
          key="connectionDetails"
          icon="plugs"
          onClick={() => openConnectionDetails('endpoints')}
          data-test-subj="elasticsearchHomeApiKeyConnectionDetails"
          data-telemetry-id={`${telemetryPrefix}-connectionDetails-popoverItem`}
        >
          {i18n.translate('xpack.elasticsearchHome.apiKeySplitButton.connectionDetails', {
            defaultMessage: 'Connection details',
          })}
        </EuiContextMenuItem>,
      ]}
    />
  );

  return (
    <EuiCopy textToCopy={apiKey ?? ''}>
      {(copy) => (
        <EuiSplitButton size={size} color="text" isLoading={isLoading}>
          <EuiSplitButton.ActionPrimary
            iconType="key"
            onClick={apiKey ? copy : () => openConnectionDetails('apiKeys')}
            data-test-subj={
              apiKey ? 'elasticsearchHomeCopyApiKey' : 'elasticsearchHomeGenerateApiKey'
            }
            data-telemetry-id={`${telemetryPrefix}-${apiKey ? 'copyApiKey' : 'generateApiKey'}`}
          >
            {apiKey
              ? i18n.translate('xpack.elasticsearchHome.apiKeySplitButton.copyApiKey', {
                  defaultMessage: 'Copy your API key',
                })
              : i18n.translate('xpack.elasticsearchHome.apiKeySplitButton.generateApiKey', {
                  defaultMessage: 'Generate API key',
                })}
          </EuiSplitButton.ActionPrimary>
          <EuiSplitButton.ActionSecondary
            iconType="chevronSingleDown"
            aria-label={i18n.translate('xpack.elasticsearchHome.apiKeySplitButton.moreOptions', {
              defaultMessage: 'More API key options',
            })}
            onClick={() => setIsPopoverOpen((open) => !open)}
            data-test-subj="elasticsearchHomeApiKeyDropdown"
            data-telemetry-id={`${telemetryPrefix}-apiKeys-openPopover`}
            popoverProps={{
              isOpen: isPopoverOpen,
              closePopover: () => setIsPopoverOpen(false),
              anchorPosition: 'downRight',
              panelPaddingSize: 'none',
              'aria-label': i18n.translate(
                'xpack.elasticsearchHome.apiKeySplitButton.optionsMenu',
                { defaultMessage: 'API key options menu' }
              ),
              children: optionsMenu,
            }}
          />
        </EuiSplitButton>
      )}
    </EuiCopy>
  );
};
