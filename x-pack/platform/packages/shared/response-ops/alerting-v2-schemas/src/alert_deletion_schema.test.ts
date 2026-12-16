/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { alertDeletionBodySchema, alertDeletionPreviewQuerySchema } from './alert_deletion_schema';

describe('alertDeletionPreviewQuerySchema', () => {
  it('parses thresholds from query string values', () => {
    expect(
      alertDeletionPreviewQuerySchema.parse({
        active_alert_delete_threshold: '30',
        inactive_alert_delete_threshold: '7',
      })
    ).toEqual({ active_alert_delete_threshold: 30, inactive_alert_delete_threshold: 7 });
  });

  it('accepts a single threshold', () => {
    expect(
      alertDeletionPreviewQuerySchema.parse({ inactive_alert_delete_threshold: '1095' })
    ).toEqual({
      inactive_alert_delete_threshold: 1095,
    });
  });

  it('requires at least one threshold', () => {
    expect(() => alertDeletionPreviewQuerySchema.parse({})).toThrow(
      'At least one of active_alert_delete_threshold or inactive_alert_delete_threshold is required.'
    );
  });

  it.each(['0', '1096', '1.5', 'abc'])('rejects the threshold %s', (value) => {
    expect(() =>
      alertDeletionPreviewQuerySchema.parse({ active_alert_delete_threshold: value })
    ).toThrow();
  });

  it('rejects unknown keys', () => {
    expect(() =>
      alertDeletionPreviewQuerySchema.parse({
        active_alert_delete_threshold: '1',
        space_id: 'other',
      })
    ).toThrow();
  });
});

describe('alertDeletionBodySchema', () => {
  it('accepts both thresholds', () => {
    expect(
      alertDeletionBodySchema.parse({
        active_alert_delete_threshold: 1,
        inactive_alert_delete_threshold: 1095,
      })
    ).toEqual({ active_alert_delete_threshold: 1, inactive_alert_delete_threshold: 1095 });
  });

  it('requires at least one threshold', () => {
    expect(() => alertDeletionBodySchema.parse({})).toThrow(
      'At least one of active_alert_delete_threshold or inactive_alert_delete_threshold is required.'
    );
  });

  it.each([0, 1096, 1.5, '7'])('rejects the threshold %s', (value) => {
    expect(() =>
      alertDeletionBodySchema.parse({ inactive_alert_delete_threshold: value })
    ).toThrow();
  });

  it('rejects unknown keys', () => {
    expect(() =>
      alertDeletionBodySchema.parse({ active_alert_delete_threshold: 1, space_id: 'other' })
    ).toThrow();
  });
});
