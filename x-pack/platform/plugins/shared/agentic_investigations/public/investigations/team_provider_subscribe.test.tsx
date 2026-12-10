/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import { registerTeamProvider, useTeamList, type TeamProvider } from './team_provider';

describe('team provider changes', () => {
  it('reads the teams again when the provider says the records changed', async () => {
    let notify = () => {};
    let status: 'suggested' | 'accepted' = 'suggested';
    const listTeams = jest.fn(async () => [{ slug: 'web', name: 'Web', status }]);
    registerTeamProvider({
      listTeams,
      subscribe: (onChange: () => void) => {
        notify = onChange;
        return () => {};
      },
    } as unknown as TeamProvider);

    const { result } = renderHook(() => useTeamList());
    await waitFor(() => expect(result.current.teams[0]?.status).toBe('suggested'));

    // A team confirmed in Nightshift: the chip must not wait out the 30-second cache.
    status = 'accepted';
    act(() => notify());
    await waitFor(() => expect(result.current.teams[0]?.status).toBe('accepted'));
    expect(listTeams).toHaveBeenCalledTimes(2);
  });
});
