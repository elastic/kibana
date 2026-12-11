/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HostItem } from '../../../../../../common/search_strategy';
import type { ObservedEntityData } from '../../../shared/components/observed_entity/types';
import { mockObservedHostData } from '../../../shared/mocks';
import { cloudFields } from './cloud_fields';

const withCloud = (cloud: HostItem['cloud']): ObservedEntityData<HostItem> => ({
  ...mockObservedHostData,
  details: { ...mockObservedHostData.details, cloud },
});

describe('cloudFields', () => {
  it('maps each row to its ECS field and reads the cloud details', () => {
    expect(cloudFields.map((row) => [row.field, row.getValues?.(mockObservedHostData)])).toEqual([
      ['cloud.provider', ['cloud-provider']],
      ['cloud.region', ['cloud-region']],
      ['cloud.instance.id', ['cloud-instance-id']],
      ['cloud.machine.type', ['cloud-machine-type']],
    ]);
  });

  it('returns undefined for every row when the host has no cloud details', () => {
    expect(cloudFields.map((row) => row.getValues?.(withCloud(undefined)))).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('returns undefined for nested fields when instance or machine are missing', () => {
    const data = withCloud({ provider: ['aws'] });

    expect(cloudFields.map((row) => row.getValues?.(data))).toEqual([
      ['aws'],
      undefined,
      undefined,
      undefined,
    ]);
  });
});
