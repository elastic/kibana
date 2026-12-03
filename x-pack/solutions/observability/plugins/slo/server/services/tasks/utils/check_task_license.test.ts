/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LicenseType } from '@kbn/licensing-types';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { BehaviorSubject, EMPTY, Subject } from 'rxjs';
import { checkTaskLicense } from './check_task_license';

describe('checkTaskLicense', () => {
  let licensing: ReturnType<typeof licensingMock.createStart>;
  let abortController: AbortController;

  const setLicense = (type: LicenseType) => {
    licensing.license$ = new BehaviorSubject(licensingMock.createLicense({ license: { type } }));
  };

  beforeEach(() => {
    licensing = licensingMock.createStart();
    abortController = new AbortController();
  });

  it('accepts a platinum license by default', async () => {
    setLicense('platinum');

    await expect(checkTaskLicense({ licensing, signal: abortController.signal })).resolves.toBe(
      'valid'
    );
  });

  it('rejects a license below platinum by default', async () => {
    setLicense('basic');

    await expect(checkTaskLicense({ licensing, signal: abortController.signal })).resolves.toBe(
      'invalid'
    );
  });

  it('accepts a license matching the given minimum license type', async () => {
    setLicense('gold');

    await expect(
      checkTaskLicense({ licensing, signal: abortController.signal, minimumLicenseType: 'gold' })
    ).resolves.toBe('valid');
  });

  it('reports an unavailable license when the license stream ends without a license', async () => {
    licensing.license$ = EMPTY;

    await expect(checkTaskLicense({ licensing, signal: abortController.signal })).resolves.toBe(
      'unavailable'
    );
  });

  it('stops waiting for the license when the run is cancelled', async () => {
    licensing.license$ = new Subject();

    const check = checkTaskLicense({ licensing, signal: abortController.signal });
    abortController.abort();

    await expect(check).resolves.toBe('cancelled');
  });

  it('does not wait for the license when the run is already cancelled', async () => {
    licensing.license$ = new Subject();
    abortController.abort();

    await expect(checkTaskLicense({ licensing, signal: abortController.signal })).resolves.toBe(
      'cancelled'
    );
  });
});
