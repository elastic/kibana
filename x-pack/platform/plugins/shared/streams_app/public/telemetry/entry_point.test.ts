/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { resolveEntryPoint, takeTaggedEntryPoint } from './entry_point';

describe('resolveEntryPoint', () => {
  it('reports in_app for every view after the first', () => {
    expect(resolveEntryPoint({ isFirstView: false, previousAppId: 'discover' })).toEqual({
      entry_point: 'in_app',
    });
  });

  it('reports reload for a reload without a previous app', () => {
    expect(resolveEntryPoint({ isFirstView: true, navigationType: 'reload' })).toEqual({
      entry_point: 'reload',
    });
  });

  it('reports navigation when a reloaded page came from another app', () => {
    expect(
      resolveEntryPoint({ isFirstView: true, navigationType: 'reload', previousAppId: 'discover' })
    ).toEqual({ entry_point: 'navigation', from_app: 'discover' });
  });

  it('reports onboarding for the onboarding tag, whatever the previous app was', () => {
    expect(
      resolveEntryPoint({
        isFirstView: true,
        taggedEntryPoint: 'onboarding',
        previousAppId: 'observabilityOnboarding',
      })
    ).toEqual({ entry_point: 'onboarding' });
  });

  it('ignores an unknown tag', () => {
    expect(resolveEntryPoint({ isFirstView: true, taggedEntryPoint: 'something-else' })).toEqual({
      entry_point: 'link',
    });
  });

  it('reports link when there is no previous app', () => {
    expect(resolveEntryPoint({ isFirstView: true, navigationType: 'navigate' })).toEqual({
      entry_point: 'link',
    });
  });

  it('reports navigation with from_app other for an app outside the allowlist', () => {
    expect(resolveEntryPoint({ isFirstView: true, previousAppId: 'my-custom-plugin' })).toEqual({
      entry_point: 'navigation',
      from_app: 'other',
    });
  });

  it.each([
    'discover',
    'dashboards',
    'visualize',
    'maps',
    'canvas',
    'home',
    'management',
    'dev_tools',
    'integrations',
    'fleet',
    'onboarding',
    'ingestHub',
    'observabilityOnboarding',
    'observability-overview',
    'observability-logs-explorer',
    'observabilityAIAssistant',
    'logs',
    'metrics',
    'apm',
    'slo',
    'ml',
    'securitySolutionUI',
    'agent_builder',
    'workflows',
  ])('keeps %s as from_app', (previousAppId) => {
    expect(resolveEntryPoint({ isFirstView: true, previousAppId })).toEqual({
      entry_point: 'navigation',
      from_app: previousAppId,
    });
  });
});

describe('takeTaggedEntryPoint', () => {
  const createHistory = (state: unknown) => ({
    location: { pathname: '/v2/unit/default/map', search: '?a=1', hash: '', state },
    replace: jest.fn(),
  });

  it('returns the tag and clears the location state', () => {
    const history = createHistory({ entryPoint: 'onboarding' });

    expect(takeTaggedEntryPoint(history)).toBe('onboarding');
    expect(history.replace).toHaveBeenCalledWith(
      expect.objectContaining({
        pathname: '/v2/unit/default/map',
        search: '?a=1',
        state: undefined,
      })
    );
  });

  it('keeps the other location state keys and removes only the tag', () => {
    const history = createHistory({ entryPoint: 'onboarding', other: 'kept' });

    expect(takeTaggedEntryPoint(history)).toBe('onboarding');
    expect(history.replace).toHaveBeenCalledWith(
      expect.objectContaining({ state: { other: 'kept' } })
    );
  });

  it('returns nothing and leaves the history alone when there is no string tag', () => {
    const history = createHistory({ entryPoint: 3 });

    expect(takeTaggedEntryPoint(history)).toBeUndefined();
    expect(takeTaggedEntryPoint(createHistory(undefined))).toBeUndefined();
    expect(history.replace).not.toHaveBeenCalled();
  });
});
