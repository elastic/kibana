/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import { navigationPluginMock } from '@kbn/navigation-plugin/public/mocks';
import { shouldHideOverviewNavOnLoad } from './overview_nav';

const setup = ({
  isDeclared = true,
  isCustom = false,
  isSetUp = true,
  alreadyHandled = false,
  withNavigation = true,
}: {
  isDeclared?: boolean;
  isCustom?: boolean;
  isSetUp?: boolean;
  alreadyHandled?: boolean;
  withNavigation?: boolean;
} = {}) => {
  const { uiSettings } = coreMock.createStart();
  uiSettings.isDeclared.mockReturnValue(isDeclared);
  uiSettings.isCustom.mockReturnValue(isCustom);
  uiSettings.get.mockReturnValue(isSetUp);
  const navigation = navigationPluginMock.createStartContract();
  navigation.hasHideItemByDefaultRun.mockReturnValue(alreadyHandled);
  return { uiSettings, navigation: withNavigation ? navigation : undefined };
};

describe('shouldHideOverviewNavOnLoad', () => {
  it('hides Overview where the server recorded Nightshift as set up', () => {
    expect(shouldHideOverviewNavOnLoad({ ...setup(), isServerless: true })).toBe(true);
  });

  it.each([
    ['Nightshift is not set up in the space', { isSetUp: false }],
    // nightshift_investigations, which registers the setting, was disabled after it was written.
    ['the setting is only a leftover value', { isCustom: true }],
    ['the setting is not registered', { isDeclared: false }],
    ['Overview was already handled for this user', { alreadyHandled: true }],
    ['the navigation plugin is unavailable', { withNavigation: false }],
  ])('does nothing when %s', (_label, overrides) => {
    expect(shouldHideOverviewNavOnLoad({ ...setup(overrides), isServerless: true })).toBe(false);
  });

  // The ids are the contract with the two Observability nav trees, so they are spelled out.
  it.each([
    [true, 'observability_project_nav'],
    [false, 'observability-overview'],
  ])('checks the Overview item of its architecture (Serverless: %s)', (isServerless, id) => {
    const { uiSettings, navigation } = setup();

    shouldHideOverviewNavOnLoad({ uiSettings, navigation, isServerless });

    expect(navigation?.hasHideItemByDefaultRun).toHaveBeenCalledWith(id);
  });
});
