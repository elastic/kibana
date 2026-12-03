/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButton } from '@elastic/eui';
import type { EuiButtonProps } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { openWiredConnectionDetails } from '@kbn/cloud/connection_details';

interface CreateApiKeyButtonProps extends Pick<EuiButtonProps, 'size' | 'iconType'> {
  'data-test-subj': string;
  telemetryId: string;
}

/** Opens the connection details flyout on its API keys tab. */
export const CreateApiKeyButton = ({
  size,
  iconType = 'key',
  'data-test-subj': testSubj,
  telemetryId,
}: CreateApiKeyButtonProps) => (
  <EuiButton
    color="text"
    size={size}
    iconType={iconType}
    onClick={() => openWiredConnectionDetails({ props: { options: { defaultTabId: 'apiKeys' } } })}
    data-test-subj={testSubj}
    data-telemetry-id={telemetryId}
  >
    {i18n.translate('xpack.elasticsearchHome.home.connectionDetails.generateApiKey', {
      defaultMessage: 'Generate API key',
    })}
  </EuiButton>
);
