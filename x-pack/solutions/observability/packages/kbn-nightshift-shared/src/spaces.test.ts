/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { of, Subject, throwError } from 'rxjs';
import {
  createNightshiftSpaceGate,
  isNightshiftSpaceGatedEndpoint,
  isNightshiftSupportedSpace,
} from './spaces';

describe('isNightshiftSupportedSpace', () => {
  it('accepts the default space only while multi-space is off', () => {
    const options = { multiSpaceEnabled: false };
    expect(isNightshiftSupportedSpace('default', options)).toBe(true);
    expect(isNightshiftSupportedSpace('marketing', options)).toBe(false);
    expect(isNightshiftSupportedSpace(undefined, options)).toBe(false);
  });

  it('accepts every space once multi-space is on', () => {
    const options = { multiSpaceEnabled: true };
    expect(isNightshiftSupportedSpace('default', options)).toBe(true);
    expect(isNightshiftSupportedSpace('marketing', options)).toBe(true);
    expect(isNightshiftSupportedSpace(undefined, options)).toBe(false);
  });
});

describe('createNightshiftSpaceGate', () => {
  it('accepts the default space without waiting for the flag', async () => {
    const gate = createNightshiftSpaceGate();
    await expect(gate.isSupportedSpace('default')).resolves.toBe(true);
    await expect(gate.isSupportedSpace(undefined)).resolves.toBe(false);
  });

  it('accepts the default space only until the flag is followed', async () => {
    const gate = createNightshiftSpaceGate();
    await expect(gate.isSupportedSpace('marketing')).resolves.toBe(false);
  });

  it('waits for the first flag value before answering for another space', async () => {
    const gate = createNightshiftSpaceGate();
    const flag$ = new Subject<boolean>();
    gate.followMultiSpaceFlag(flag$);

    const answer = gate.isSupportedSpace('marketing');
    flag$.next(true);
    await expect(answer).resolves.toBe(true);
  });

  it('follows the multi-space flag', async () => {
    const gate = createNightshiftSpaceGate();
    const flag$ = new Subject<boolean>();
    gate.followMultiSpaceFlag(flag$);

    flag$.next(true);
    await expect(gate.isSupportedSpace('marketing')).resolves.toBe(true);

    flag$.next(false);
    await expect(gate.isSupportedSpace('marketing')).resolves.toBe(false);
  });

  it('replaces the flag source on a later call', async () => {
    const gate = createNightshiftSpaceGate();
    const first$ = new Subject<boolean>();
    gate.followMultiSpaceFlag(first$);
    first$.next(true);
    await expect(gate.isSupportedSpace('marketing')).resolves.toBe(true);

    gate.followMultiSpaceFlag(of(false));
    await expect(gate.isSupportedSpace('marketing')).resolves.toBe(false);
    expect(first$.observed).toBe(false);
  });

  it('treats a flag read error as off', async () => {
    const gate = createNightshiftSpaceGate();
    gate.followMultiSpaceFlag(throwError(() => new Error('LaunchDarkly unavailable')));
    await expect(gate.isSupportedSpace('marketing')).resolves.toBe(false);
  });
});

describe('isNightshiftSpaceGatedEndpoint', () => {
  it('gates writes and leaves reads open', () => {
    expect(isNightshiftSpaceGatedEndpoint('POST /internal/nightshift/sources')).toBe(true);
    expect(isNightshiftSpaceGatedEndpoint('PUT /internal/nightshift/sources/{id}')).toBe(true);
    expect(isNightshiftSpaceGatedEndpoint('DELETE /internal/nightshift/sources/{id}')).toBe(true);
    expect(isNightshiftSpaceGatedEndpoint('GET /internal/nightshift/sources')).toBe(false);
  });

  it('leaves an exempt write open, so a space set up earlier can be taken down', () => {
    const exempt = new Set(['POST /internal/nightshift/investigations/service_account/_disable']);

    expect(
      isNightshiftSpaceGatedEndpoint(
        'POST /internal/nightshift/investigations/service_account/_disable',
        exempt
      )
    ).toBe(false);
    expect(
      isNightshiftSpaceGatedEndpoint(
        'POST /internal/nightshift/investigations/service_account/_enable',
        exempt
      )
    ).toBe(true);
  });
});
