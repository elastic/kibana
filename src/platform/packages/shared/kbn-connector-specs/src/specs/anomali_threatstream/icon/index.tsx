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
 * Anomali mark.
 *
 * Source: elastic/integrations, packages/ti_anomali/img/anomali.svg (viewBox 0 0 50 50). Keeps
 * its two paths with the path data unchanged and drops the Illustrator metadata (DOCTYPE,
 * entities, private data). The dot keeps the brand blue #0075C9; the arch is #243746, which
 * createBrandIcon reverses to white on dark surfaces.
 */
const AnomaliMark = (props: React.SVGProps<SVGSVGElement>) => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 50 50" {...props}>
    <path
      fill="#0075C9"
      d="M25,34.23c-2.5,0-3.7-0.38-3.7-2.52c0-2.15,1.19-2.52,3.7-2.52c2.5,0,3.69,0.38,3.69,2.52C28.69,33.86,27.5,34.23,25,34.23"
    />
    <path d="M34.78,15.31c-2.08-4.11-4.54-6.85-9.8-6.85c-5.59,0-7.99,3.29-9.76,6.86L3.1,39.56c-0.21,0.43-0.19,0.93,0.06,1.33c0.25,0.41,0.69,0.65,1.17,0.65h2.94c0.52,0,0.99-0.29,1.23-0.76l12.18-24.22c1.1-2.2,2.35-3.1,4.31-3.1c1.99,0,3.25,0.9,4.35,3.1l12.18,24.22c0.24,0.47,0.71,0.76,1.23,0.76h2.94c0.48,0,0.91-0.24,1.17-0.65c0.25-0.41,0.27-0.91,0.06-1.33L34.78,15.31z" />
  </svg>
);

export default createBrandIcon(AnomaliMark, '#243746');
