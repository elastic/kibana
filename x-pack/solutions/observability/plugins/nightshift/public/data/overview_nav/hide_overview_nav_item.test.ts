/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import { navigationPluginMock } from '@kbn/navigation-plugin/public/mocks';
import { NIGHTSHIFT_UI_PRIVILEGES } from '@kbn/nightshift-shared';
import { spacesPluginMock } from '@kbn/spaces-plugin/public/mocks';
import type { Space } from '@kbn/spaces-plugin/public';
import {
  hideOverviewNavItem,
  OVERVIEW_NAV_ITEM_ID,
  restoreOverviewNavItem,
} from './hide_overview_nav_item';
import { showOverviewHiddenToast } from './overview_hidden_toast';

jest.mock('./overview_hidden_toast', () => ({ showOverviewHiddenToast: jest.fn() }));

const showToastMock = showOverviewHiddenToast as jest.Mock;

const setup = ({
  isServerless = false,
  canShow = true,
  alreadyHidden = false,
  completeOverview = true,
  solution = 'oblt',
  setUp = true,
  hideResult = 'hidden',
  withNavigation = true,
}: {
  isServerless?: boolean;
  canShow?: boolean;
  alreadyHidden?: boolean;
  completeOverview?: boolean;
  solution?: string;
  setUp?: boolean;
  hideResult?: 'hidden' | 'skipped';
  withNavigation?: boolean;
} = {}) => {
  const coreStart = coreMock.createStart();
  coreStart.application.capabilities = {
    ...coreStart.application.capabilities,
    nightshift: { [NIGHTSHIFT_UI_PRIVILEGES.show]: canShow },
  };
  (coreStart.pricing.isFeatureAvailable as jest.Mock).mockReturnValue(completeOverview);

  const navigation = navigationPluginMock.createStartContract();
  navigation.isItemHiddenByDefault.mockReturnValue(alreadyHidden);
  navigation.hideItemByDefault.mockResolvedValue(hideResult);

  const spaces = spacesPluginMock.createStartContract();
  spaces.getActiveSpace = jest.fn().mockResolvedValue({ solution } as Pick<Space, 'solution'>);
  const isNightshiftSetUp = jest.fn().mockResolvedValue(setUp);

  const run = () =>
    hideOverviewNavItem({
      coreStart,
      pluginsStart: {
        navigation: withNavigation ? navigation : undefined,
        spaces,
      },
      isServerless,
      isNightshiftSetUp,
    });

  return { run, navigation, isNightshiftSetUp };
};

describe('hideOverviewNavItem', () => {
  beforeEach(() => showToastMock.mockClear());

  it.each([
    ['Serverless', true, OVERVIEW_NAV_ITEM_ID.serverless],
    ['stateful', false, OVERVIEW_NAV_ITEM_ID.stateful],
  ])('hides the %s Overview item and tells the user', async (_label, isServerless, id) => {
    const { run, navigation } = setup({ isServerless });

    await run();

    expect(navigation.hideItemByDefault).toHaveBeenCalledWith(id);
    expect(showToastMock).toHaveBeenCalledTimes(1);
  });

  it('shows no toast when the navigation plugin left the item where it was', async () => {
    const { run } = setup({ hideResult: 'skipped' });

    await run();

    expect(showToastMock).not.toHaveBeenCalled();
  });

  // A caller's setup check may cost a request, so it must come after every free check.
  it.each([
    ['Overview was already hidden once for this user', { alreadyHidden: true }],
    ['the navigation plugin is unavailable', { withNavigation: false }],
    ['the user cannot see Nightshift', { canShow: false }],
    [
      'the Serverless item is "Get started", not Overview',
      { isServerless: true, completeOverview: false },
    ],
    ['the stateful space is not an Observability space', { solution: 'es' }],
  ])('neither reads the setup status nor hides when %s', async (_label, overrides) => {
    const { run, navigation, isNightshiftSetUp } = setup(overrides);

    await run();

    expect(isNightshiftSetUp).not.toHaveBeenCalled();
    expect(navigation.hideItemByDefault).not.toHaveBeenCalled();
  });

  it('does not hide Overview where Nightshift is not set up', async () => {
    const { run, navigation } = setup({ setUp: false });

    await run();

    expect(navigation.hideItemByDefault).not.toHaveBeenCalled();
  });
});

describe('restoreOverviewNavItem', () => {
  it.each([
    ['Serverless', true, OVERVIEW_NAV_ITEM_ID.serverless],
    ['stateful', false, OVERVIEW_NAV_ITEM_ID.stateful],
  ])('puts the %s Overview item back once it was hidden', async (_label, isServerless, id) => {
    const navigation = navigationPluginMock.createStartContract();
    navigation.isItemHiddenByDefault.mockReturnValue(true);

    await restoreOverviewNavItem({ pluginsStart: { navigation }, isServerless });

    expect(navigation.restoreItemHiddenByDefault).toHaveBeenCalledWith(id);
  });

  it('does nothing for a user it never hid Overview for', async () => {
    const navigation = navigationPluginMock.createStartContract();

    await restoreOverviewNavItem({ pluginsStart: { navigation }, isServerless: true });

    expect(navigation.restoreItemHiddenByDefault).not.toHaveBeenCalled();
  });
});
