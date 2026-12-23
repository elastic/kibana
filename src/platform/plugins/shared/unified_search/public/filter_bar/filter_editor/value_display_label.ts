/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", or the "Server Side
 * Public License, v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { css } from '@emotion/css';
import type { EuiThemeComputed } from '@elastic/eui';
import { EMPTY_LABEL } from '@kbn/field-formats-common';

export const getValueDisplayLabel = (value: string): string => (value === '' ? EMPTY_LABEL : value);

export const getValueOptionClassName = (
  value: string,
  theme: EuiThemeComputed
): string | undefined =>
  value === '' ? css({ color: theme.colors.textSubdued, fontStyle: 'italic' }) : undefined;
