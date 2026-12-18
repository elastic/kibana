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

  describe.each([50, 10_000])('with a limit of %s', (limit) => {
    it('is not at the limit below it', () => {
      expect(isAtObservablesLimit(limit - 1, limit)).toBe(false);
    });

    it('is at the limit once the case holds that many', () => {
      expect(isAtObservablesLimit(limit, limit)).toBe(true);
    });

    it('is at the limit past it', () => {
      expect(isAtObservablesLimit(limit + 7, limit)).toBe(true);
    });
  });
});
