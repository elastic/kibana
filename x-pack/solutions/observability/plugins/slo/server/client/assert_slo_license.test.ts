/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { licenseMock } from '@kbn/licensing-plugin/common/licensing.mock';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { SecurityException } from '../errors';
import { assertSloLicense } from './assert_slo_license';

describe('assertSloLicense', () => {
  const createLicensing = (type: 'basic' | 'platinum' | 'enterprise') => {
    const licensing = licensingMock.createStart();
    licensing.getLicense.mockResolvedValue(licenseMock.createLicense({ license: { type } }));
    return licensing;
  };

  it.each(['platinum', 'enterprise'] as const)('allows a %s license', async (type) => {
    await expect(assertSloLicense(createLicensing(type))).resolves.toBeUndefined();
  });

  it('rejects a basic license', async () => {
    const assertion = assertSloLicense(createLicensing('basic'));

    await expect(assertion).rejects.toBeInstanceOf(SecurityException);
    await expect(assertion).rejects.toThrow(
      'Platinum license or higher is needed to make use of this feature.'
    );
  });
});
