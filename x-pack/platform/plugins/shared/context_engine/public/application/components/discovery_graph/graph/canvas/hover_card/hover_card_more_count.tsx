/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiText } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import React from 'react';

export interface HoverCardMoreCountProps {
  count: number;
}

export const HoverCardMoreCount = ({ count }: HoverCardMoreCountProps): React.ReactElement => (
  <EuiText size="xs" color="subdued">
    <FormattedMessage
      id="xpack.contextEngine.discoveryGraph.hoverCard.moreCountDescription"
      defaultMessage="+{count, number} more"
      values={{ count }}
    />
  </EuiText>
);
