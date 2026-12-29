/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiText } from '@elastic/eui';
import React from 'react';

export const HoverCardError = ({ message }: { message: string }): React.ReactElement => (
  <EuiText size="xs" color="danger" data-test-subj="contextDiscoveryGraphHoverCardError">
    {message}
  </EuiText>
);
