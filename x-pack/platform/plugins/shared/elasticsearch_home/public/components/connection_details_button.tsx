/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonIcon, EuiToolTip } from '@elastic/eui';
import type { EuiButtonIconProps } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { openWiredConnectionDetails } from '@kbn/cloud/connection_details';
import { useTelemetryId } from '../context';

interface ConnectionDetailsButtonProps {
  size?: EuiButtonIconProps['size'];
  'data-test-subj': string;
}

export const ConnectionDetailsButton = ({
  size = 's',
  'data-test-subj': dataTestSubj,
}: ConnectionDetailsButtonProps) => {
  const getTelemetryId = useTelemetryId();

  return (
    <EuiToolTip
      content={i18n.translate('xpack.elasticsearchHome.home.connectionDetails.tooltip', {
        defaultMessage: 'Connection details',
      })}
    >
      <EuiButtonIcon
        display="base"
        size={size}
        iconSize="m"
        iconType="plugs"
        color="text"
        onClick={() => openWiredConnectionDetails()}
        data-test-subj={dataTestSubj}
        data-telemetry-id={getTelemetryId('connectionDetails')}
        aria-label={i18n.translate('xpack.elasticsearchHome.home.connectionDetails.ariaLabel', {
          defaultMessage: 'Show connection details for connecting to the Elasticsearch API',
        })}
      />
    </EuiToolTip>
  );
};
