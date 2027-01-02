/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { EuiIcon } from '@elastic/eui';
import React from 'react';
import { useBrandFill } from '../../../brand_icon';
import type { ConnectorIconProps } from '../../../types';

/**
 * The ONYPHE symbol, with the paths unchanged: https://search.onyphe.io/images/logos/OnypheIcon.svg.
 * Its dark blue parts turn white on a dark background.
 */
const OnypheIcon = ({
  outerFill,
  ...props
}: React.SVGProps<SVGSVGElement> & { outerFill: string }) => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" {...props}>
    <path
      fill={outerFill}
      d="M22.125 30.5a.25.25 0 01-.125.331 16.179 16.179 0 01-8.59.96A16 16 0 018.144 2.064a.25.25 0 01.34.106l.213.444a.243.243 0 01-.03.26c-1.902 2.346-1.085 8.845 2.168 15.603 3.252 6.757 7.804 11.4 10.822 11.375a.242.242 0 01.218.147l.25.5z"
    />
    <path
      fill="#0202CE"
      d="M25.107 17.451a9.312 9.312 0 01-4.292 6.403c-1.286.592-4.321-2.572-6.455-7.202-2.134-4.63-2.554-8.976-1.268-9.568a9.436 9.436 0 014.34-.334 9.314 9.314 0 017.675 10.701z"
    />
    <path
      fill={outerFill}
      d="M31.785 18.602a15.971 15.971 0 01-7.991 11.375.097.097 0 01-.133-.036l-.317-.538a.097.097 0 01.037-.136 15.124 15.124 0 007.648-10.79c1.382-8.27-4.3-16.077-12.693-17.44-2.945-.477-5.599-.194-8.16.857a.098.098 0 01-.125-.053l-.234-.491a.097.097 0 01.053-.125A16 16 0 0131.787 18.6l-.002.002z"
    />
  </svg>
);

export default (props: ConnectorIconProps) => {
  const outerFill = useBrandFill('#00004C');
  return (
    <EuiIcon type={(iconProps) => <OnypheIcon outerFill={outerFill} {...iconProps} />} {...props} />
  );
};
