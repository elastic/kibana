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

// Abnormal AI mark, traced from the vendor's official favicon (https://abnormal.ai/favicon-196x196.png):
// the three straight strokes at their pixel edges. Abnormal publishes no SVG of this mark.
const AbnormalSecurityIcon = (props: React.SVGProps<SVGSVGElement>) => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="22 22 152 152" {...props}>
    <path
      fillRule="evenodd"
      d="M60 48H97L128 148H110L78.5 48.6L47 148H29Z M118 48H136L167 148H149Z"
    />
  </svg>
);

export default createBrandIcon(AbnormalSecurityIcon, '#000000');
