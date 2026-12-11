/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButton, type EuiButtonProps } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { openWiredConnectionDetails } from '@kbn/cloud/connection_details';

export const CreateApiKeyButton = ({
  size = 's',
  'data-test-subj': dataTestSubj,
  telemetryId,
}: {
  size?: EuiButtonProps['size'];
  'data-test-subj'?: string;
  telemetryId?: string;
}) => (
  <EuiButton
    color="text"
    iconType="plusCircle"
    size={size}
    onClick={() => openWiredConnectionDetails({ props: { options: { defaultTabId: 'apiKeys' } } })}
    data-test-subj={dataTestSubj}
    data-telemetry-id={telemetryId}
  >
    {i18n.translate('xpack.elasticsearchHome.createApiKeyButton.label', {
      defaultMessage: 'Create API key',
    })}
  </EuiButton>
);
