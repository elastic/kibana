/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toSingleLine } from './to_single_line';

describe('toSingleLine', () => {
  it('joins the lines of an Elasticsearch error with single spaces', () => {
    expect(toSingleLine('search_phase_execution_exception\n  Root causes:\r\n    logs-*')).toBe(
      'search_phase_execution_exception Root causes: logs-*'
    );
  });
});
