/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { synth } from '@elastic/esql';
import type { ESQLColumnData } from './types';
import { createSummaryFromColumnsAfter } from './summary_from_columns_after';

const column = (name: string): ESQLColumnData => ({ name, type: 'keyword', userDefined: false });

describe('createSummaryFromColumnsAfter', () => {
  it('returns the names of the columns that columnsAfter produces', () => {
    const summary = createSummaryFromColumnsAfter(() => [column('a'), column('b.c')]);

    expect(summary(synth.cmd`USER_AGENT ua = uaString`)).toEqual({
      newColumns: new Set(['a', 'b.c']),
    });
  });

  it('calls columnsAfter with the command and no previous columns, so only new columns are reported', () => {
    const columnsAfter = jest.fn(() => [column('new')]);
    const command = synth.cmd`USER_AGENT ua = uaString`;

    createSummaryFromColumnsAfter(columnsAfter)(command);

    expect(columnsAfter).toHaveBeenCalledWith(command, []);
  });
});
