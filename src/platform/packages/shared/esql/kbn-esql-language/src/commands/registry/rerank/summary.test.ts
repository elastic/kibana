/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { synth } from '@elastic/esql';
import type { ESQLCommand } from '@elastic/esql/types';
import { mockSummaryContext } from '../../../__tests__/commands/context_fixtures';
import { rerankCommand } from '.';

const summary = (command: ESQLCommand) =>
  rerankCommand.methods.summary?.(command, '', mockSummaryContext);

describe('RERANK summary', () => {
  it('returns _score as new column when no target field is specified', () => {
    const command = synth.cmd`RERANK "query" ON field`;

    expect(summary(command)).toEqual({ newColumns: new Set(['_score']) });
  });

  it('returns target field as new column when specified', () => {
    const command = synth.cmd`RERANK my_score = "query" ON field`;

    expect(summary(command)).toEqual({ newColumns: new Set(['my_score']) });
  });
});
