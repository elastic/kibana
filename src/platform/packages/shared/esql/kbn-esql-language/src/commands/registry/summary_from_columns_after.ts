/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ESQLCommand } from '@elastic/esql/types';
import type { ESQLColumnData, ESQLCommandSummary } from './types';

/** Builds the `summary` of a command whose new columns are exactly what its `columnsAfter` adds. */
export const createSummaryFromColumnsAfter =
  (columnsAfter: (command: ESQLCommand, previousColumns: ESQLColumnData[]) => ESQLColumnData[]) =>
  (command: ESQLCommand): ESQLCommandSummary => ({
    newColumns: new Set(columnsAfter(command, []).map(({ name }) => name)),
  });
