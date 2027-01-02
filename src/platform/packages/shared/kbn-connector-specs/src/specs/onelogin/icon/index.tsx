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
// OneLogin brand mark, taken unchanged from the 48x48 entry of the vendor's own favicon
// (https://developers.onelogin.com/favicon.ico). OneLogin publishes the mark only as a raster;
// its light ring keeps it readable on dark surfaces.
import icon from './onelogin.png';

export default (props: ConnectorIconProps) => {
  return <EuiIcon type={icon} {...props} />;
};
