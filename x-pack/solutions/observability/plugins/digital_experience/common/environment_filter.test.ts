/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENVIRONMENT_ALL_VALUE, ENVIRONMENT_NOT_DEFINED_VALUE } from '@kbn/apm-types';
import { environmentFilter } from './environment_filter';

const FIELDS = ['service.environment', 'resource.attributes.deployment.environment.name'];

describe('environmentFilter', () => {
  it.each([undefined, ENVIRONMENT_ALL_VALUE])('matches everything for %s', (environment) => {
    expect(environmentFilter(FIELDS, environment)).toEqual({ match_all: {} });
  });

  it('matches the environment in any of the fields', () => {
    expect(environmentFilter(FIELDS, 'production')).toEqual({
      bool: {
        should: FIELDS.map((field) => ({ term: { [field]: 'production' } })),
        minimum_should_match: 1,
      },
    });
  });

  it('matches the "Not defined" sentinel or none of the fields set', () => {
    expect(environmentFilter(FIELDS, ENVIRONMENT_NOT_DEFINED_VALUE)).toEqual({
      bool: {
        should: [
          { term: { 'service.environment': ENVIRONMENT_NOT_DEFINED_VALUE } },
          { bool: { must_not: FIELDS.map((field) => ({ exists: { field } })) } },
        ],
        minimum_should_match: 1,
      },
    });
  });
});
