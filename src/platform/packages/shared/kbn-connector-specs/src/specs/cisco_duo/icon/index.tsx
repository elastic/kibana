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

/**
 * Cisco Duo mark: two overlapping circles forming the "Duo" symbol.
 * Brand colour: #6DC04B (Duo green). Reversed to white on dark surfaces
 * by createBrandIcon.
 *
 * Source: Cisco Duo brand guidelines. The paths represent the stylised
 * two-circle mark (symbol only, no wordmark) in a square viewBox.
 */
const CiscoDuoIcon = (props: React.SVGProps<SVGSVGElement>) => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" {...props}>
    <path d="M8.5 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16Zm0 12.8a4.8 4.8 0 1 1 0-9.6 4.8 4.8 0 0 1 0 9.6Z" />
    <path
      d="M15.5 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16Zm0 12.8a4.8 4.8 0 1 1 0-9.6 4.8 4.8 0 0 1 0 9.6Z"
      opacity=".6"
    />
  </svg>
);

export default createBrandIcon(CiscoDuoIcon, '#6DC04B');
