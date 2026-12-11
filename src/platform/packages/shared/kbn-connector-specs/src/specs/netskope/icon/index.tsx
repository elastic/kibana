/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { createBrandIcon } from '../../../brand_icon';

// Netskope logo from the Elastic Netskope integration package (packages/netskope/img/netskope-logo.svg).
// The paths are unchanged; the viewBox is cropped to the drawn mark. The orange and blue parts keep
// their brand colours; the grey parts take the brand fill, so they turn white in dark mode.
const NetskopeIcon = (props: React.SVGProps<SVGSVGElement>) => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="17 19 158 86" {...props}>
    <path
      fill="#FF8300"
      d="M56,50.1c-0.9,2.1-2.2,4.2-4.1,6c-4,4-9,5.6-14.2,5.8l19.5,19.5c0.3-5.2,1.8-10.2,5.8-14.2 c1.8-1.8,3.9-3.1,6-4.1C63,60.9,58.2,56.1,56,50.1z"
    />
    <path
      fill="#FF8300"
      d="M51.7,94.2c7.4-7.4,7.4-19.4,0-26.8c-7.4-7.4-19.4-7.4-26.8,0c-7.4,7.4-7.4,19.4,0,26.8 C32.3,101.6,44.3,101.6,51.7,94.2"
    />
    <path d="M90.1,29.1c7.4,7.4,7.4,19.4,0,26.8c-7.4,7.4-19.4,7.4-26.8,0c-7.4-7.4-7.4-19.4,0-26.8 C70.7,21.7,82.7,21.7,90.1,29.1" />
    <path
      fill="#00A7CE"
      d="M166.9,29.1c-7.4-7.4-19.4-7.4-26.8,0c-3.6,3.6-5.4,8.2-5.5,12.8l0,0c-0.3,5.2-1.8,10.2-5.8,14.2 c-1.8,1.8-3.9,3.2-6,4.1c6.1,2.2,10.9,7,13.1,13.1c0.9-2.2,2.2-4.2,4.1-6c4-4,9-5.6,14.2-5.8l0,0c4.7-0.1,9.3-2,12.8-5.5 C174.3,48.5,174.3,36.5,166.9,29.1z M160.3,49.3c-1.8,1.8-4.3,2.8-6.8,2.8c-2.6,0-5-1-6.8-2.8c-3.8-3.8-3.8-9.9,0-13.7 c1.8-1.8,4.3-2.8,6.8-2.8c2.6,0,5,1,6.8,2.8c1.8,1.8,2.8,4.3,2.8,6.8C163.2,45.1,162.2,47.5,160.3,49.3z"
    />
    <path d="M128.5,67.5c7.4,7.4,7.4,19.4,0,26.8c-7.4,7.4-19.4,7.4-26.8,0c-7.4-7.4-7.4-19.4,0-26.8 C109.1,60.1,121.1,60.1,128.5,67.5" />
    <path d="M101.5,56.1c-4-4-5.6-9-5.8-14.2L76.1,61.4c5.2,0.3,10.2,1.8,14.2,5.8c4,4,5.6,9,5.8,14.2l19.5-19.5 C110.5,61.7,105.5,60.1,101.5,56.1" />
  </svg>
);

export default createBrandIcon(NetskopeIcon, '#55565A');
