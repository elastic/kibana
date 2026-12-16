/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IconType } from '@elastic/eui';
import type { TableGridCellActionIcon } from './model';

/** The EUI icon that both renderers draw for each of the model's cell action icons. */
export const cellActionIcons: Readonly<Record<TableGridCellActionIcon, IconType>> = {
  add: 'plusCircle',
  copy: 'copy',
  filter: 'filter',
  remove: 'cross',
  subtract: 'minusCircle',
};
