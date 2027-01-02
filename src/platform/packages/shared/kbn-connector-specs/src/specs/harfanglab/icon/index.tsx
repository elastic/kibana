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
 * HarfangLab logo mark, in the brand color #102335. createBrandIcon turns it white on dark
 * surfaces.
 *
 * Source: elastic/integrations, packages/harfanglab/img/harfanglab-logo.svg. The path is
 * unchanged. The fill attribute was removed, and the 728 x 1206 viewBox was widened to a square to
 * center the mark.
 */
const HarfangLabIcon = (props: React.SVGProps<SVGSVGElement>) => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="-239 0 1206 1206" {...props}>
    <path d="M485.3 636.1C485.3 569.2 431.1 515 364.2 515C297.3 515 243.1 569.2 243.1 636.1V0.599976C109.3 0.599976 0.800049 109.1 0.800049 242.9V1003.2C134.6 1003.2 243.1 894.7 243.1 760.9V963.1C243.1 1096.9 351.6 1205.4 485.4 1205.4V768.9C485.4 765 485.3 761.1 485.1 757.2H485.4V636.1H485.3ZM485.3 0.599976V177.1V529.4C510.4 557.9 525.7 595.2 525.7 636.1V894.9C569.1 960.2 643.3 1003.2 727.6 1003.2V242.8C727.6 109 619.1 0.599976 485.3 0.599976Z" />
  </svg>
);

export default createBrandIcon(HarfangLabIcon, '#102335');
