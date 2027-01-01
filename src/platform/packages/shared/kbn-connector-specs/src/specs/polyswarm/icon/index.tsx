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

// PolySwarm logo from the Elastic PolySwarm integration package (packages/ti_polyswarm/img/logo.svg),
// unchanged. The white mark on its purple disc reads on light and dark backgrounds.
const PolySwarmIcon = (props: React.SVGProps<SVGSVGElement>) => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 715.79 715.79" {...props}>
    <circle cx="357.89" cy="357.89" r="357.89" fill="#6d3aec" />
    <path
      fill="#ffffff"
      d="M200.4,254.6h236.32c35.37,0,64.14,28.77,64.14,64.14s-28.77,64.14-64.14,64.14h-127.87c-10.07,0-18.26,8.19-18.26,18.26s8.19,18.26,18.26,18.26h127.86c55.5,0,100.66-45.15,100.66-100.66s-45.16-100.66-100.66-100.66h-236.31c-10.07,0-18.26,8.19-18.26,18.26s8.19,18.26,18.26,18.26"
    />
    <path
      fill="#ffffff"
      d="M436.72,134h-91.65c-10.07,0-18.26,8.19-18.26,18.26s8.19,18.26,18.26,18.26h91.65c81.72,0,148.22,66.49,148.22,148.23s-66.5,148.22-148.22,148.22h-232.82c-10.07,0-18.26,8.19-18.26,18.26s8.19,18.25,18.26,18.25h232.82c101.87,0,184.74-82.87,184.74-184.74s-82.87-184.75-184.74-184.75"
    />
    <path
      fill="#ffffff"
      d="M330.85,318.74c0-10.07-8.19-18.26-18.26-18.26h-44.5c-10.07,0-18.26,8.19-18.26,18.26s8.08,18.26,14.76,18.26h44.5c12.82,0,21.77-7.51,21.77-18.26"
    />
    <path
      fill="#ffffff"
      d="M273.05,551.05h-105.65c-10.07,0-18.26,8.19-18.26,18.26s8.19,18.25,18.26,18.25h105.65c10.07,0,18.26-8.19,18.26-18.25s-8.2-18.26-18.26-18.26"
    />
  </svg>
);

export default (props: ConnectorIconProps) => <EuiIcon type={PolySwarmIcon} {...props} />;
