/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { EuiIcon } from '@elastic/eui';
import type { ConnectorIconProps } from '../../../types';
// OPNsense brand mark, taken unchanged from the opnsense/core repository
// (src/opnsense/www/themes/opnsense/build/images/icon-logo.svg).
import opnsenseIcon from './opnsense.svg';

export default (props: ConnectorIconProps) => {
  return <EuiIcon type={opnsenseIcon} {...props} />;
};
