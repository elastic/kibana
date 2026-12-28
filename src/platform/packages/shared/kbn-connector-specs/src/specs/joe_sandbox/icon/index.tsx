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
import { useBrandFill } from '../../../brand_icon';
import type { ConnectorIconProps } from '../../../types';

// Joe Security ring mark, cut from the official logo (https://www.joesecurity.org/img/assets/logo.svg);
// paths unchanged, square viewBox, wordmark dropped. The black arc reverses to white on dark surfaces.
const JoeSandboxGlyph = ({
  arcFill,
  ...props
}: React.SVGProps<SVGSVGElement> & { arcFill: string }) => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="36.1 -0.15 50 50" fill="none" {...props}>
    <path
      d="M55.4466 6.32294C65.8184 3.31896 76.6589 9.28082 79.6629 19.6526C82.6438 29.9245 76.8202 40.6805 66.5867 43.7997L65.7493 41.0492C74.5615 38.3603 79.5246 29.0487 76.8356 20.2365C74.1773 11.5088 64.9964 6.54574 56.238 9.08107L55.439 6.32294H55.4466Z"
      fill="#E03B3B"
    />
    <path
      d="M74.1082 4.43298C85.5249 11.747 88.8592 26.9282 81.5452 38.3526C76.7819 45.7972 68.3769 50.1073 59.5493 49.6309L59.7798 45.2902C70.9276 45.8894 80.4466 37.3385 81.0458 26.1907C81.4376 18.9228 77.8882 12.0082 71.765 8.09L74.1082 4.43298Z"
      fill="#1E5F8D"
    />
    <path
      d="M77.7728 31.1999C74.4078 40.5345 64.1205 45.3823 54.7782 42.0173C54.3172 41.8482 53.8562 41.6639 53.4106 41.4564L54.1021 39.9506C62.2997 43.6844 71.9723 40.0735 75.7062 31.876C75.8905 31.4688 76.0596 31.0539 76.2132 30.6313L77.7728 31.1922V31.1999Z"
      fill="#153C59"
    />
    <path
      d="M57.7749 46.796C45.9741 45.1135 37.6843 34.2961 39.1287 22.4568L44.1302 23.0638C43.0162 32.1756 49.4006 40.5038 58.4894 41.7945L57.7749 46.7883V46.796Z"
      fill="#4F93C4"
    />
    <path
      d="M46.12 38.7982C39.0441 31.1768 38.9442 19.4144 45.8895 11.6779L46.4043 12.1465C39.6972 19.6219 39.797 30.9694 46.6271 38.3295L46.12 38.8059V38.7982Z"
      fill={arcFill}
    />
    <path
      d="M36.8467 17.1327C40.3347 6.94526 49.8767 0.0768281 60.648 0L60.6634 2.51228C50.96 2.58142 42.3629 8.76609 39.2207 17.947L36.8467 17.1327Z"
      fill="#153C59"
    />
    <path
      d="M80.4311 16.7793C82.1444 20.8127 82.5593 25.2765 81.6297 29.5558L77.6961 28.703C78.449 25.238 78.1109 21.6194 76.728 18.3542L80.4311 16.7793Z"
      fill="#9CC3DE"
    />
  </svg>
);

export default (props: ConnectorIconProps) => {
  const arcFill = useBrandFill('#010101');
  return (
    <EuiIcon
      type={(iconProps) => <JoeSandboxGlyph arcFill={arcFill} {...iconProps} />}
      {...props}
    />
  );
};
