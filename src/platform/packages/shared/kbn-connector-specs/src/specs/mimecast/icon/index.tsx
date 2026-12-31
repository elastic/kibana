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

// Mimecast logo from the Elastic Mimecast integration package (packages/mimecast/img/mimecast.svg).
// The path is unchanged.
const MimecastIcon = (props: React.SVGProps<SVGSVGElement>) => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 222 177" {...props}>
    <g transform="translate(0,177) scale(0.1,-0.1)" stroke="none">
      <path d="M90 885 l0 -795 205 0 205 0 0 615 0 615 200 0 200 0 0 -615 0 -615 205 0 205 0 0 615 0 615 165 0 c172 0 215 -8 229 -45 3 -9 6 -280 6 -601 l0 -584 205 0 206 0 -3 638 -3 637 -24 58 c-52 132 -173 224 -321 247 -39 6 -384 10 -872 10 l-808 0 0 -795z" />
    </g>
  </svg>
);

export default createBrandIcon(MimecastIcon, '#000000');
