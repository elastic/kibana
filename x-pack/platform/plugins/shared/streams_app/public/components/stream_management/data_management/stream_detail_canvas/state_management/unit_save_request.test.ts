/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Unit } from '../../../../../services/unit_repository';
import { getUnitSaveRequest } from './unit_save_request';

const unit: Unit = {
  unit: {
    sources: [{ id: 'src', type: 'otlp', supported_telemetry: ['logs'] }],
    destinations: [
      { id: 'local-es', type: 'elasticsearch', supported_telemetry: ['logs'] },
      { id: 'bucket', type: 's3', supported_telemetry: ['logs'] },
    ],
    pipelines: [],
  },
  ui_metadata: {},
};

describe('getUnitSaveRequest', () => {
  it('sends the secrets of the draft destinations still on the unit, and no local key', () => {
    expect(
      getUnitSaveRequest({
        nextUnit: unit,
        draftDestinations: {
          'local-es': {},
          bucket: { secrets: { 'bucket-secret-key': 's3-secret' } },
          removed: { secrets: { 'removed-secret': 'gone' } },
        },
      })
    ).toEqual({
      unit,
      secrets: { 'bucket-secret-key': 's3-secret' },
    });
  });
});
