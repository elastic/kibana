/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';

import { asSpaceId } from '@kbn/core-spaces-common';

import { useSpaceItems } from './use_space_items';
import type { Space } from '../../../common';

jest.mock('../../space_avatar', () => ({
  getSpaceAvatarComponent: () => Promise.resolve(() => null),
}));

jest.mock('../../space_solution_badge', () => ({
  SpaceSolutionBadge: () => null,
}));

const createSpace = (overrides: Partial<Omit<Space, 'id'>> & { id?: string } = {}): Space => {
  const { id = 'test-space', ...rest } = overrides;
  return {
    id: asSpaceId(id),
    name: 'Test Space',
    disabledFeatures: [],
    ...rest,
  };
};

describe('useSpaceItems', () => {
  it('maps spaces to space items and sets the active space item', () => {
    const spaces = [
      createSpace({ id: 'alpha', name: 'Alpha' }),
      createSpace({ id: 'beta', name: 'Beta' }),
    ];

    const { result } = renderHook(() => useSpaceItems({ spaces, activeSpaceId: 'beta' }));

    expect(result.current.spaceItems).toHaveLength(2);
    expect(result.current.spaceItems[0]).toMatchObject({ id: 'alpha', name: 'Alpha' });
    expect(result.current.spaceItems[1]).toMatchObject({ id: 'beta', name: 'Beta' });
    expect(result.current.activeSpaceItem).toMatchObject({ id: 'beta', name: 'Beta' });
  });

  it('has no active space item when the active space is unknown or not set', () => {
    const spaces = [createSpace({ id: 'alpha' })];

    const unknown = renderHook(() => useSpaceItems({ spaces, activeSpaceId: 'missing' }));
    expect(unknown.result.current.activeSpaceItem).toBeUndefined();

    const unset = renderHook(() => useSpaceItems({ spaces, activeSpaceId: null }));
    expect(unset.result.current.activeSpaceItem).toBeUndefined();
  });

  it('returns no items while spaces are not loaded', () => {
    const { result } = renderHook(() => useSpaceItems({ activeSpaceId: 'alpha' }));

    expect(result.current.spaceItems).toEqual([]);
    expect(result.current.activeSpaceItem).toBeUndefined();
  });

  it('derives the solution label and icon from the space solution', () => {
    const spaces = [createSpace({ id: 'sec', name: 'Security', solution: 'security' })];

    const { result } = renderHook(() => useSpaceItems({ spaces, activeSpaceId: 'sec' }));

    expect(result.current.spaceItems[0].solution).toBe('Security');
    expect(result.current.spaceItems[0].solutionIcon).toBe('logoSecurity');
    expect(result.current.activeSpaceItem).toMatchObject({
      solution: 'Security',
      solutionIcon: 'logoSecurity',
    });
  });

  it('falls back to the classic solution when the space has none', () => {
    const spaces = [createSpace({ id: 'plain', name: 'Plain' })];

    const { result } = renderHook(() => useSpaceItems({ spaces, activeSpaceId: 'plain' }));

    expect(result.current.spaceItems[0].solution).toBe('Classic');
    expect(result.current.spaceItems[0].solutionIcon).toBe('logoElasticStack');
  });

  it('always provides a badge; showing it is up to the context switcher', () => {
    const spaces = [createSpace({ id: 'sec', solution: 'security' })];

    const { result } = renderHook(() => useSpaceItems({ spaces, activeSpaceId: 'sec' }));

    expect(result.current.spaceItems[0].badge).toBeDefined();
  });

  it('uses the serverless project type solution for every space on serverless', () => {
    const spaces = [
      createSpace({ id: 'a', name: 'A', solution: 'oblt' }),
      createSpace({ id: 'b', name: 'B' }),
    ];

    const { result } = renderHook(() =>
      useSpaceItems({
        spaces,
        activeSpaceId: 'a',
        isServerless: true,
        serverlessProjectType: 'security',
      })
    );

    result.current.spaceItems.forEach((item) => {
      expect(item.solution).toBe('Security');
      expect(item.solutionIcon).toBe('logoSecurity');
    });
    expect(result.current.activeSpaceItem?.solution).toBe('Security');
  });

  it('uses the space solution on serverless until the project type is known', () => {
    const spaces = [createSpace({ id: 'a', name: 'A', solution: 'oblt' })];

    const { result } = renderHook(() =>
      useSpaceItems({ spaces, activeSpaceId: 'a', isServerless: true })
    );

    expect(result.current.spaceItems[0].solution).toBe('Observability');
  });

  it('ignores the serverless project type when not running on serverless', () => {
    const spaces = [createSpace({ id: 'a', name: 'A', solution: 'oblt' })];

    const { result } = renderHook(() =>
      useSpaceItems({ spaces, activeSpaceId: 'a', serverlessProjectType: 'security' })
    );

    expect(result.current.spaceItems[0].solution).toBe('Observability');
  });

  it('recomputes the items when the serverless project type changes', () => {
    const spaces = [createSpace({ id: 'a', name: 'A' })];

    const { result, rerender } = renderHook(
      (props: { serverlessProjectType: 'security' | 'observability' }) =>
        useSpaceItems({
          spaces,
          activeSpaceId: 'a',
          isServerless: true,
          serverlessProjectType: props.serverlessProjectType,
        }),
      { initialProps: { serverlessProjectType: 'security' } }
    );
    expect(result.current.activeSpaceItem?.solution).toBe('Security');

    rerender({ serverlessProjectType: 'observability' });
    expect(result.current.activeSpaceItem?.solution).toBe('Observability');
  });
});
