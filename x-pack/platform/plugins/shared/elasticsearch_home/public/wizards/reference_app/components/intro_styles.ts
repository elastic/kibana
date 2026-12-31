/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import type { UseEuiTheme } from '@elastic/eui';

export const repoUrlField = ({ euiTheme }: UseEuiTheme) => css`
  max-inline-size: ${euiTheme.components.forms.maxWidth};
`;

export const screenshot = css`
  display: block;
  inline-size: 100%;
  block-size: auto;
`;
