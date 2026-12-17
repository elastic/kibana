/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { kiLabelCapitalizeCss } from '../../../../ki/shared/ki_type_display';

/** Group and type labels are capitalized on the canvas, the card must match. */
export const CapitalizedLabel = ({ children }: { children: string }): React.ReactElement => (
  <span css={kiLabelCapitalizeCss}>{children}</span>
);
