/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ESQLCommand } from '@elastic/esql/types';
import { mockSummaryContext } from '../../../__tests__/commands/context_fixtures';
import { METRICS_INFO_COLUMNS } from './columns_after';
import { metricsInfoCommand } from '.';

describe('METRICS_INFO > summary', () => {
  const mockCommand = { name: 'metrics_info' } as ESQLCommand;

  it('returns exactly the fixed set of metrics info columns', () => {
    const result = metricsInfoCommand.methods.summary?.(mockCommand, '', mockSummaryContext);

    expect(result).toEqual({
      newColumns: new Set(METRICS_INFO_COLUMNS.map((column) => column.name)),
    });
  });
});
