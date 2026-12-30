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
  EuiCopy,
  EuiIcon,
  EuiPopover,
  EuiSplitButton,
} from '@elastic/eui';
import type { EuiSplitButtonProps } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { openWiredConnectionDetails } from '@kbn/cloud/connection_details';
import { useHomeServices, useTelemetryId } from '../context';

interface ApiKeySplitButtonProps {
  apiKey?: string | null;
  isLoading?: boolean;
  fill?: boolean;
  size?: EuiSplitButtonProps['size'];
}

export const ApiKeySplitButton = ({
  apiKey,
  isLoading = false,
  fill = true,
  size = 'm',
}: ApiKeySplitButtonProps) => {
  const { application } = useHomeServices();
  const getTelemetryId = useTelemetryId();
  const [isPopoverOpen, setIsPopoverOpen] = useState(false);

  const openConnectionDetails = (tabId: 'apiKeys' | 'endpoints') => {
    setIsPopoverOpen(false);
    openWiredConnectionDetails({ props: { options: { defaultTabId: tabId } } });
  };

  const button = (
    <EuiCopy textToCopy={apiKey ?? ''}>
      {(copy) => (
        <EuiSplitButton
          fill={fill}
          size={size}
          color={fill ? 'primary' : 'text'}
          isLoading={isLoading}
        >
          <EuiSplitButton.ActionPrimary
            onClick={apiKey ? copy : () => openConnectionDetails('apiKeys')}
            data-test-subj={
              apiKey ? 'elasticsearchHomeCopyApiKey' : 'elasticsearchHomeGenerateApiKey'
            }
            data-telemetry-id={getTelemetryId(apiKey ? 'copyApiKey' : 'generateApiKey')}
          >
            <EuiIcon type="key" css={{ marginRight: 8 }} aria-hidden />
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
              defaultMessage: 'More options',
            })}
            onClick={() => setIsPopoverOpen((open) => !open)}
            data-test-subj="elasticsearchHomeApiKeyDropdown"
            data-telemetry-id={getTelemetryId('apiKeys-openPopover')}
          />
        </EuiSplitButton>
      )}
    </EuiCopy>
  );

  return (
    <EuiPopover
      button={button}
      isOpen={isPopoverOpen}
      closePopover={() => setIsPopoverOpen(false)}
      panelPaddingSize="none"
      anchorPosition="downRight"
      aria-label={i18n.translate('xpack.elasticsearchHome.apiKeySplitButton.optionsMenu', {
        defaultMessage: 'API key options menu',
      })}
    >
      <EuiContextMenuPanel
        items={[
          <EuiContextMenuItem
            key="manageApiKeys"
            icon="key"
            onClick={() => {
              setIsPopoverOpen(false);
              application.navigateToApp('management', { path: 'security/api_keys' });
            }}
            data-test-subj="elasticsearchHomeManageApiKeys"
            data-telemetry-id={getTelemetryId('manageApiKeys-popoverItem')}
          >
            {i18n.translate('xpack.elasticsearchHome.apiKeySplitButton.manageApiKeys', {
              defaultMessage: 'Manage API keys',
            })}
          </EuiContextMenuItem>,
          <EuiContextMenuItem
            key="connectionDetails"
            icon="plugs"
            onClick={() => openConnectionDetails('endpoints')}
            data-test-subj="elasticsearchHomeApiKeyConnectionDetails"
            data-telemetry-id={getTelemetryId('connectionDetails-popoverItem')}
          >
            {i18n.translate('xpack.elasticsearchHome.apiKeySplitButton.connectionDetails', {
              defaultMessage: 'Connection details',
            })}
          </EuiContextMenuItem>,
        ]}
      />
    </EuiPopover>
  );
};
