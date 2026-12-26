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

// The "G" of the official GLPI logo, without the "LPI":
// https://raw.githubusercontent.com/glpi-project/glpi/11.0.14/public/pics/logos/sources/GLPI_Logo-color.svg
const GlpiIcon = (props: React.SVGProps<SVGSVGElement>) => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="-7 1 90 90" {...props}>
    <path
      d="M33.63,73.6A52.48,52.48,0,0,1,16,66.42a30.43,30.43,0,0,1-1.14-50.1C23.89,9.7,34.4,7,45.24,5.39A111.91,111.91,0,0,1,69,4.2c2.74.18,3.7,1.26,3.56,4-.14,2.9-1.88,2.59-3.91,2.58-8.2,0-16.28.75-24.08,3.58-13.09,4.76-19.74,13.5-19.68,26C24.9,53.05,31.37,61.21,45,65.78c3.21.25,6.58-.22,9.39,2a54.86,54.86,0,0,0,13.41.89c2.53-.08,3.35.91,3.27,3.32-.06,2.15,0,3.67-3,3.94-9.12.81-18.16.09-27.22-.77C38.24,75.64,35.72,75.63,33.63,73.6Z"
      fill="#00a5f3"
    />
    <path
      d="M54.41,67.75a37.67,37.67,0,0,1-9.39-2c8-4.51,13.42-11,15.51-20,.55-2.42-1.11-3.69-3.17-4.45-4.16-1.54-8.53-1.69-12.89-1.85a63.55,63.55,0,0,1-6.58-.32A85.25,85.25,0,0,1,58.75,33,29,29,0,0,1,70,33c5.11,1.2,7.72,5.21,6.54,10.3-1.83,7.91-7.76,12.78-13.38,17.82C60.45,63.59,57.34,65.57,54.41,67.75Z"
      fill="#80d2f8"
    />
    <path
      d="M33.63,73.6l7.23,1.53a153.31,153.31,0,0,1-27.78,12c-.76.29-.87-.07-.72-.71,6-3.27,12.07-6.5,18.05-9.86C31.66,75.82,33.43,75.51,33.63,73.6Z"
      fill="#82d3f8"
    />
    <path
      d="M11,87.86a5.31,5.31,0,0,1-3.25,1.08c.42-1.3,1.58-1.34,2.46-1.78C10.53,87.38,11,87.42,11,87.86Z"
      fill="#a3defa"
    />
    <path d="M11,87.86l-.79-.7,2.11-.79.72.71A2.47,2.47,0,0,1,11,87.86Z" fill="#97daf9" />
  </svg>
);

export default (props: ConnectorIconProps) => <EuiIcon type={GlpiIcon} {...props} />;
