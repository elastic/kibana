/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isSupportedAwsRegion } from './aws_region';
import { AWS_SSM_REGION_MAX_LENGTH } from './types';

describe('isSupportedAwsRegion', () => {
  it.each(['us-east-1', 'eu-west-1', 'ap-southeast-2', 'us-gov-west-1', 'me-central-1'])(
    'accepts %s',
    (region) => {
      expect(isSupportedAwsRegion(region)).toBe(true);
    }
  );

  it.each([
    ['a Region of China', 'cn-north-1'],
    ['a Region of an isolated partition', 'us-iso-east-1'],
    ['a Region of the other isolated partition', 'us-isob-east-1'],
    ['an empty Region', ''],
    ['uppercase letters', 'US-EAST-1'],
    ['a Region without a number', 'us-east'],
    ['a host', 'us-east-1.evil.example'],
    ['a path', 'us-east-1/x'],
    ['a Region over the maximum length', `us-${'east'.repeat(AWS_SSM_REGION_MAX_LENGTH)}-1`],
  ])('refuses %s', (_, region) => {
    expect(isSupportedAwsRegion(region)).toBe(false);
  });
});
