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

// Forescout logo from the Elastic Forescout integration package (packages/forescout/img/forescout-logo.svg).
// The paths and transforms are unchanged; the viewBox is cropped to a square around the mark.
const ForescoutIcon = (props: React.SVGProps<SVGSVGElement>) => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="194 4 386 386" {...props}>
    <g transform="translate(400, 200) scale(0.7, 0.7)">
      <g transform="translate(-580, -30)">
        <path d="M608.1,217.6L325,89.3c-35-15.9-50.6-57.2-34.7-92.2c7-15.4,19.3-27.7,34.7-34.7l283.1-128.3l34.8,76.9 L389.5,25.9L643,140.8L608.1,217.6z" />
        <path d="M748.8,25.9c0,80.5-20.3,159.6-59.3,230l77.3,34.5c88.5-165.3,88.5-363.9,0-529.1l-77.3,34.5 C728.5,-133.7,748.9,-54.6,748.8,25.9z" />
      </g>
    </g>
  </svg>
);

export default createBrandIcon(ForescoutIcon, '#39A6DE');
