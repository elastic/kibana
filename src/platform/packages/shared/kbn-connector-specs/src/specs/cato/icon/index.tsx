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

// Cato Networks mark from the Elastic Cato Networks integration package
// (elastic/integrations packages/cato_networks/img/cato_networks-logo.svg), path unchanged.
const CatoIcon = (props: React.SVGProps<SVGSVGElement>) => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 147 147" {...props}>
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M73.5 147C114.093 147 147 114.093 147 73.5C147 32.9071 114.093 0 73.5 0C32.9071 0 0 32.9071 0 73.5C0 114.093 32.9071 147 73.5 147ZM73.5 122.583C100.608 122.583 122.583 100.608 122.583 73.5C122.583 46.3922 100.608 24.4169 73.5 24.4169C46.3922 24.4169 24.4169 46.3922 24.4169 73.5C24.4169 100.608 46.3922 122.583 73.5 122.583Z"
    />
  </svg>
);

export default createBrandIcon(CatoIcon, '#158864');
