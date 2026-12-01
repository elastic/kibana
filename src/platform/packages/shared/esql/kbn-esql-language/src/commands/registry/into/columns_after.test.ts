/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { synth } from '@elastic/esql';
import type { ESQLColumnData } from '../types';
import { columnsAfter } from './columns_after';

describe('INTO > columnsAfter', () => {
  it('replaces the input columns with the write summary', () => {
    const previousColumns: ESQLColumnData[] = [{ name: 'a', type: 'keyword', userDefined: false }];
    const result = columnsAfter(synth.cmd`INTO dest`, previousColumns, '');

    expect(result.map(({ name, type }) => [name, type])).toEqual([
      ['total', 'long'],
      ['created', 'long'],
      ['updated', 'long'],
      ['version_conflicts', 'long'],
      ['failures', 'long'],
      ['failure_details', 'keyword'],
    ]);
  });
});
