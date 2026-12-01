/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isIsoDateTime } from './iso_date_time';

describe('isIsoDateTime', () => {
  it('accepts ISO 8601 dates and times', () => {
    expect(isIsoDateTime('2026-11-02T18:40:12.000Z')).toBe(true);
    expect(isIsoDateTime('2026-11-02T18:40:12+01:00')).toBe(true);
  });

  it('rejects text that Date.parse would read as a date', () => {
    expect(isIsoDateTime('Turn 3')).toBe(false);
    expect(isIsoDateTime('Customer 42')).toBe(false);
    expect(isIsoDateTime('2026-11-02')).toBe(false);
    expect(isIsoDateTime(undefined)).toBe(false);
  });

  it('rejects dates that do not exist', () => {
    expect(isIsoDateTime('2026-13-02T18:40:12.000Z')).toBe(false);
  });
});
