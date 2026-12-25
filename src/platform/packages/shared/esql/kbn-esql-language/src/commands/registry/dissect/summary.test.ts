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
import { dissectCommand } from '.';

const summary = (command: ESQLCommand) =>
  dissectCommand.methods.summary?.(command, '', mockSummaryContext);

describe('DISSECT > summary', () => {
  it('adds the DISSECT pattern columns as fields', () => {
    const result = summary(synth.cmd`DISSECT agent "%{firstWord}"`);

    expect(result).toEqual({ newColumns: new Set(['firstWord']) });
  });
});
