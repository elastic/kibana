/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Unit } from '../../../../../services/unit_repository';
import { localElasticsearchCredentialName } from '../../../../streams_layout/destinations/destination_models';
import {
  UNIT_CHECK_KEY_PLACEHOLDER,
  getUnitCheckRequest,
  getUnitSaveRequest,
} from './unit_save_request';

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
  it('sends the secrets and keys of the draft destinations still on the unit', () => {
    expect(
      getUnitSaveRequest({
        nextUnit: unit,
        draftDestinations: {
          'local-es': { apiKeyPatterns: ['logs-*'] },
          bucket: { secrets: { 'bucket-secret-key': 's3-secret' } },
          removed: { secrets: { 'removed-secret': 'gone' }, apiKeyPatterns: ['metrics-*'] },
        },
      })
    ).toEqual({
      unit,
      secrets: { 'bucket-secret-key': 's3-secret' },
      destinationKeysToCreate: [{ id: 'local-es', patterns: ['logs-*'] }],
    });
  });
});

describe('getUnitCheckRequest', () => {
  it('sends a placeholder for each key the Save would create and the other secrets as they are', () => {
    expect(
      getUnitCheckRequest({
        unit,
        secrets: { 'bucket-secret-key': 's3-secret' },
        destinationKeysToCreate: [{ id: 'local-es', patterns: ['logs-*'] }],
      })
    ).toEqual({
      unit,
      secrets: {
        'bucket-secret-key': 's3-secret',
        [localElasticsearchCredentialName('local-es')]: UNIT_CHECK_KEY_PLACEHOLDER,
      },
    });
  });
});
