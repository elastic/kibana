/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { mockObservables } from '../../containers/mock';
import {
  getTotalObservables,
  isAtObservablesLimit,
  isNearObservablesLimit,
  useObservablesLimit,
} from './observables_limit';

jest.mock('../../common/lib/kibana');

const { useCasesConfig } = jest.requireMock('../../common/lib/kibana');

describe('observables limit', () => {
  describe('useObservablesLimit', () => {
    it('is 50 while new observables go to the case field', () => {
      useCasesConfig.mockReturnValue({ observablesTypeWritesEnabled: false });

      const { result } = renderHook(() => useObservablesLimit());

      expect(result.current).toBe(50);
    });

    it('is 10,000 while new observables go to their own store', () => {
      useCasesConfig.mockReturnValue({ observablesTypeWritesEnabled: true });

      const { result } = renderHook(() => useObservablesLimit());

      expect(result.current).toBe(10_000);
    });
  });

  describe('getTotalObservables', () => {
    it('is the total across both stores', () => {
      expect(getTotalObservables({ totalObservables: 120, observables: mockObservables })).toBe(
        120
      );
    });

    it('counts the case field observables when the case has no total', () => {
      expect(getTotalObservables({ totalObservables: null, observables: mockObservables })).toBe(
        mockObservables.length
      );
    });
  });

  describe.each([
    [50, 44, 45, 50],
    [10_000, 8_999, 9_000, 10_000],
  ])('with a limit of %s', (limit, belowNear, near, atLimit) => {
    it('is neither near nor at the limit below 90% of it', () => {
      expect(isNearObservablesLimit(belowNear, limit)).toBe(false);
      expect(isAtObservablesLimit(belowNear, limit)).toBe(false);
    });

    it('is near the limit from 90% of it', () => {
      expect(isNearObservablesLimit(near, limit)).toBe(true);
      expect(isNearObservablesLimit(atLimit - 1, limit)).toBe(true);
      expect(isAtObservablesLimit(atLimit - 1, limit)).toBe(false);
    });

    it('is at the limit, and no longer near it, once the case holds that many', () => {
      expect(isAtObservablesLimit(atLimit, limit)).toBe(true);
      expect(isNearObservablesLimit(atLimit, limit)).toBe(false);
    });

    it('is at the limit past it', () => {
      expect(isAtObservablesLimit(atLimit + 7, limit)).toBe(true);
    });
  });
});
