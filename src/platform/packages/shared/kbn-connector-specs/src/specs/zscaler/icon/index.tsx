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

// The cloud mark of the Zscaler logo in Kibana's home plugin
// (src/platform/plugins/shared/home/public/assets/logos/zscaler.svg), without the wordmark.
// The path coordinates are unchanged; the viewBox is a square around the mark.
const ZscalerIcon = (props: React.SVGProps<SVGSVGElement>) => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="68 26 230 230" {...props}>
    <path d="M291.36 142.38c3.58 21.86-15.41 34.17-34.64 35.59-12.24 25.17-55.41 42.16-92.79 23.84-16 2.43-24.77-1.57-31.54-9.21 13.68-17.6 55.09-49.27 105.68-32.92 27 8.72 34-11.78 27.23-19.47-25.48-28.94-83-2.89-85.08-.72 22.6-34.57 103.44-44.27 111.14 2.89m-77.47-39.73c.14-.05-18.37-6.59-44.26 4.59a30 30 0 0 1-3.06-1.32c24.9-16.53 46.73-23.56 65.43-20.83-11.3-13-65.6-22.56-96.71 8.6-38.46-7.57-65.36 25-63.83 54.78s34 48.3 52.5 43.28a5.5 5.5 0 0 1 1.34 0c4.09-19.67 20.8-65.43 88.59-89.1" />
  </svg>
);

export default createBrandIcon(ZscalerIcon, '#009CDA');
