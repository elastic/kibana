/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { monaco } from '@kbn/code-editor';
import { getNoTimeFieldWarning } from './no_time_field_warning';

describe('getNoTimeFieldWarning', () => {
  it('is a warning on the first line', () => {
    const { severity, startLineNumber } = getNoTimeFieldWarning();

    expect(severity).toBe(monaco.MarkerSeverity.Warning);
    expect(startLineNumber).toBe(1);
  });

  it('explains how to use the time range', () => {
    const { message } = getNoTimeFieldWarning();

    expect(message).toContain('No time field was detected');
    expect(message).toContain('| WHERE <date_field> >= ?_tstart AND <date_field> < ?_tend');
  });
});
