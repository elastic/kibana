/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { EuiIcon, useEuiTheme } from '@elastic/eui';
import type { ConnectorIconProps } from '../../../types';

// OpenCTI mark from the OpenCTI repository
// (opencti-platform/opencti-front/src/static/images/logo_light.svg and logo_dark.svg), paths
// unchanged; the clip path, a rectangle covering the whole view box, is left out. The two files
// differ only in fill: #0015a8 on light surfaces and #0FBCFF on dark ones.
const LIGHT_FILL = '#0015a8';
const DARK_FILL = '#0FBCFF';

const OpenctiGlyph = (props: React.SVGProps<SVGSVGElement>) => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36" {...props}>
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M34.4242 35.5365L0.34021 1.81516L1.98252 0.190323L36.0665 33.9117L34.4242 35.5365Z"
    />
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M0.34021 33.9117L34.4242 0.190323L36.0665 1.81516L1.98252 35.5365L0.34021 33.9117Z"
    />
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M28.0555 1.81526L18.1378 11.624L8.22809 1.8149L9.87081 0.190491L18.1383 8.3744L26.4135 0.190132L28.0555 1.81526Z"
    />
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M18.1796 24.1151L19.0118 24.9386L28.0843 33.9113L26.4423 35.5365L18.1798 27.3648L9.92193 35.5363L8.27948 33.9116L18.1796 24.1151Z"
    />
    <path d="M19.8089 2.13972L18.0332 0.38298L16.2576 2.13972L18.0332 3.89647L19.8089 2.13972Z" />
    <path d="M19.8104 33.9269L18.0348 32.1702L16.2592 33.9269L18.0348 35.6837L19.8104 33.9269Z" />
  </svg>
);

export default (props: ConnectorIconProps) => {
  const { colorMode } = useEuiTheme();
  const fill = colorMode === 'DARK' ? DARK_FILL : LIGHT_FILL;
  return <EuiIcon type={(iconProps) => <OpenctiGlyph fill={fill} {...iconProps} />} {...props} />;
};
