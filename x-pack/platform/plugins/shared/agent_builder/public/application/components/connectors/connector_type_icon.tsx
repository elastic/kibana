/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense } from 'react';
import type { EuiSkeletonCircleProps, IconSize } from '@elastic/eui';
import { EuiIcon, EuiSkeletonCircle } from '@elastic/eui';
import { useKibana } from '../../hooks/use_kibana';

export interface ConnectorTypeIconProps {
  actionTypeId: string;
  /** Icon the connector spec serves: an EUI glyph name or a relative internal URL. */
  icon?: string;
  size?: IconSize;
}

const toSkeletonSize = (size: IconSize): EuiSkeletonCircleProps['size'] => {
  if (size === 'original') return 'm';
  if (size === 'xxl') return 'xl';
  return size;
};

export const ConnectorTypeIcon: React.FC<ConnectorTypeIconProps> = ({
  actionTypeId,
  icon,
  size = 'm',
}) => {
  const {
    services: {
      plugins: { triggersActionsUi },
    },
  } = useKibana();

  const iconType = triggersActionsUi.getConnectorTypeIcon(actionTypeId, icon);

  return (
    <Suspense fallback={<EuiSkeletonCircle size={toSkeletonSize(size)} />}>
      <EuiIcon type={iconType} size={size} aria-hidden={true} />
    </Suspense>
  );
};
