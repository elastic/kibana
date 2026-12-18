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

    const { result } = renderHook(() => useSpaceItems({ spaces, activeSpace: spaces[1] }));

    expect(result.current.spaceItems).toHaveLength(2);
    expect(result.current.spaceItems[0]).toMatchObject({ id: 'alpha', name: 'Alpha' });
    expect(result.current.spaceItems[1]).toMatchObject({ id: 'beta', name: 'Beta' });
    expect(result.current.activeSpaceItem).toMatchObject({ id: 'beta', name: 'Beta' });
  });

  it('has no active space item when activeSpace is null', () => {
    const spaces = [createSpace({ id: 'alpha' })];

    const { result } = renderHook(() => useSpaceItems({ spaces, activeSpace: null }));
    expect(result.current.activeSpaceItem).toBeUndefined();
  });

  it('falls back to activeSpace while spaces are not loaded', () => {
    const activeSpace = createSpace({ id: 'alpha', name: 'Alpha', solution: 'security' });
    const { result } = renderHook(() => useSpaceItems({ activeSpace }));

    expect(result.current.spaceItems).toEqual([]);
    expect(result.current.activeSpaceItem).toMatchObject({
      id: 'alpha',
      name: 'Alpha',
      solution: 'Security',
      solutionIcon: 'logoSecurity',
    });
  });

  it('derives the solution label and icon from the space solution', () => {
    const spaces = [createSpace({ id: 'sec', name: 'Security', solution: 'security' })];

    const { result } = renderHook(() => useSpaceItems({ spaces, activeSpace: spaces[0] }));

    expect(result.current.spaceItems[0].solution).toBe('Security');
    expect(result.current.spaceItems[0].solutionIcon).toBe('logoSecurity');
    expect(result.current.activeSpaceItem).toMatchObject({
      solution: 'Security',
      solutionIcon: 'logoSecurity',
    });
  });

  it('falls back to the classic solution when the space has none', () => {
    const spaces = [createSpace({ id: 'plain', name: 'Plain' })];

    const { result } = renderHook(() => useSpaceItems({ spaces, activeSpace: spaces[0] }));

    expect(result.current.spaceItems[0].solution).toBe('Classic');
    expect(result.current.spaceItems[0].solutionIcon).toBe('logoElasticStack');
  });

  it('always provides a badge; showing it is up to the context switcher', () => {
    const spaces = [createSpace({ id: 'sec', solution: 'security' })];

    const { result } = renderHook(() => useSpaceItems({ spaces, activeSpace: spaces[0] }));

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
        activeSpace: spaces[0],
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
      useSpaceItems({ spaces, activeSpace: spaces[0], isServerless: true })
    );

    expect(result.current.spaceItems[0].solution).toBe('Observability');
  });

  it('ignores the serverless project type when not running on serverless', () => {
    const spaces = [createSpace({ id: 'a', name: 'A', solution: 'oblt' })];

    const { result } = renderHook(() =>
      useSpaceItems({ spaces, activeSpace: spaces[0], serverlessProjectType: 'security' })
    );

    expect(result.current.spaceItems[0].solution).toBe('Observability');
  });

  it('recomputes the items when the serverless project type changes', () => {
    const spaces = [createSpace({ id: 'a', name: 'A' })];

    const { result, rerender } = renderHook(
      (props: { serverlessProjectType: 'security' | 'observability' }) =>
        useSpaceItems({
          spaces,
          activeSpace: spaces[0],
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
