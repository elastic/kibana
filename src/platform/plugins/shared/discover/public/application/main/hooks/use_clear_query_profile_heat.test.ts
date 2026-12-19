/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { renderHook } from '@testing-library/react';
import { clearQueryProfileHeat } from '@kbn/data-plugin/public';
import { FetchStatus } from '../../types';
import { useClearQueryProfileHeatOnFetch } from './use_clear_query_profile_heat';

jest.mock('@kbn/data-plugin/public', () => ({ clearQueryProfileHeat: jest.fn() }));

describe('useClearQueryProfileHeatOnFetch', () => {
  beforeEach(() => jest.clearAllMocks());

  it('takes the shares off the editor when the query starts to run again', () => {
    const { rerender } = renderHook(
      ({ status }) => useClearQueryProfileHeatOnFetch('tab-a', status),
      {
        initialProps: { status: FetchStatus.COMPLETE },
      }
    );
    expect(clearQueryProfileHeat).not.toHaveBeenCalled();

    rerender({ status: FetchStatus.LOADING });

    expect(clearQueryProfileHeat).toHaveBeenCalledTimes(1);
    // Only the editor of this tab, so another tab keeps its shares.
    expect(clearQueryProfileHeat).toHaveBeenCalledWith('tab-a');
  });

  it('leaves them while nothing is loading', () => {
    const { rerender } = renderHook(
      ({ status }) => useClearQueryProfileHeatOnFetch('tab-a', status),
      {
        initialProps: { status: FetchStatus.UNINITIALIZED },
      }
    );

    rerender({ status: FetchStatus.COMPLETE });
    rerender({ status: FetchStatus.ERROR });

    expect(clearQueryProfileHeat).not.toHaveBeenCalled();
  });
});
