/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useState } from 'react';
import { EuiIcon } from '@elastic/eui';
import type { EuiIconProps } from '@elastic/eui';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { ResolveConnectorTypeIconParams } from '../utils/resolve_connector_type_icon';
import {
  DEFAULT_CONNECTOR_TYPE_ICON,
  resolveConnectorTypeIcon,
} from '../utils/resolve_connector_type_icon';

export interface ConnectorTypeIconProps extends Omit<EuiIconProps, 'type' | 'onError'> {
  actionTypeId: string;
  iconUrl?: string;
  actionTypeRegistry?: ResolveConnectorTypeIconParams['actionTypeRegistry'];
}

const ConnectorTypeIconWithFallback = ({
  actionTypeId,
  iconUrl,
  actionTypeRegistry,
  ...iconProps
}: ConnectorTypeIconProps): React.JSX.Element => {
  const { http } = useKibana().services;
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const icon = resolveConnectorTypeIcon({
    basePath: http?.basePath,
    actionTypeRegistry,
    actionTypeId,
    iconUrl: failedUrl === null ? iconUrl : undefined,
  });

  if (!icon || icon === failedUrl) {
    return <EuiIcon {...iconProps} type={DEFAULT_CONNECTOR_TYPE_ICON} />;
  }

  return (
    <EuiIcon
      {...iconProps}
      key={typeof icon === 'string' ? icon : undefined}
      type={icon}
      onError={typeof icon === 'string' ? () => setFailedUrl(icon) : undefined}
    />
  );
};

/** Renders the connector icon and lets the surrounding Suspense boundary handle lazy icons. */
export const ConnectorTypeIcon = (props: ConnectorTypeIconProps): React.JSX.Element => (
  <ConnectorTypeIconWithFallback
    key={JSON.stringify([props.actionTypeId, props.iconUrl])}
    {...props}
  />
);
