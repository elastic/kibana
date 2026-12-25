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

const RecordedFutureIcon = (props: React.SVGProps<SVGSVGElement>) => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 45.8 43" fillRule="evenodd" {...props}>
    <path d="M23,18.4c-1.8,0-3.3,1.5-3.3,3.3S21.2,25,23,25s3.3-1.5,3.3-3.3l0,0C26.3,19.9,24.8,18.4,23,18.4L23,18.4z" />
    <path d="M42.5,18.4c-1.8,0-3.3,1.5-3.3,3.3c0,1.8,1.5,3.3,3.3,3.3c1.8,0,3.3-1.5,3.3-3.3l0,0 C45.8,19.9,44.3,18.4,42.5,18.4C42.5,18.4,42.5,18.4,42.5,18.4z" />
    <path d="M3.3,18.4c-1.8,0-3.3,1.5-3.3,3.3C0,23.5,1.5,25,3.3,25s3.3-1.5,3.3-3.3l0,0C6.6,19.9,5.1,18.4,3.3,18.4 C3.3,18.4,3.3,18.4,3.3,18.4z" />
    <path d="M20.2,40.2L20.2,40.2v-9.7l0,0c0-1.5,1.2-2.7,2.7-2.7c1.5,0,2.7,1.2,2.7,2.7l0,0v9.7l0,0v0 c0,1.5-1.2,2.7-2.7,2.7C21.4,43,20.2,41.8,20.2,40.2L20.2,40.2z" />
    <path d="M30,35.3L30,35.3V8.1l0,0c-0.1-1.5,1.1-2.8,2.6-2.9c1.5-0.1,2.8,1.1,2.9,2.6c0,0.1,0,0.2,0,0.3l0,0v27.1l0,0 v0.1c-0.1,1.5-1.4,2.6-2.9,2.6C31.2,37.8,30.1,36.7,30,35.3L30,35.3z" />
    <path d="M10.4,35.3L10.4,35.3V8.1c0-1.5,1.2-2.7,2.7-2.7s2.7,1.2,2.7,2.7v27.1l0,0v0.1c0,1.5-1.2,2.7-2.7,2.7 S10.4,36.8,10.4,35.3L10.4,35.3z" />
    <path d="M20.2,12.4L20.2,12.4V2.7l0,0c0-1.5,1.2-2.7,2.7-2.7c1.5,0,2.7,1.2,2.7,2.7l0,0v9.7l0,0v0.1 c0,1.5-1.2,2.7-2.7,2.7C21.4,15.2,20.2,14,20.2,12.4L20.2,12.4z" />
  </svg>
);

// Recorded Future logomark, from the Elastic integration package
// (elastic/integrations packages/ti_recordedfuture/img/logo.svg); paths unchanged.
export default createBrandIcon(RecordedFutureIcon, '#222222');
