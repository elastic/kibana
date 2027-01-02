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
import { hideOverviewNavItem } from './hide_overview_nav_item';
import { showOverviewHiddenToast } from './overview_hidden_toast';

jest.mock('./overview_hidden_toast', () => ({ showOverviewHiddenToast: jest.fn() }));

const showToastMock = showOverviewHiddenToast as jest.Mock;

const setup = ({
  isServerless = false,
  canShow = true,
  alreadyHidden = false,
  completeOverview = true,
  solution = 'oblt',
  hideResult = 'hidden',
  withNavigation = true,
}: {
  isServerless?: boolean;
  canShow?: boolean;
  alreadyHidden?: boolean;
  completeOverview?: boolean;
  solution?: string;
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
  navigation.hasHideItemByDefaultRun.mockReturnValue(alreadyHidden);
  navigation.hideItemByDefault.mockResolvedValue(hideResult);

  const spaces = spacesPluginMock.createStartContract();
  spaces.getActiveSpace = jest.fn().mockResolvedValue({ solution } as Pick<Space, 'solution'>);

  const run = () =>
    hideOverviewNavItem({
      coreStart,
      pluginsStart: {
        navigation: withNavigation ? navigation : undefined,
        spaces,
      },
      isServerless,
    });

  return { run, navigation };
};

describe('hideOverviewNavItem', () => {
  beforeEach(() => showToastMock.mockClear());

  it.each([
    // The ids are the contract with the two Observability nav trees, so they are spelled out.
    ['Serverless', true, 'observability_project_nav'],
    ['stateful', false, 'observability-overview'],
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

  it.each([
    ['Overview was already hidden once for this user', { alreadyHidden: true }],
    ['the navigation plugin is unavailable', { withNavigation: false }],
    ['the user cannot see Nightshift', { canShow: false }],
    [
      'the Serverless item is "Get started", not Overview',
      { isServerless: true, completeOverview: false },
    ],
    ['the stateful space is not an Observability space', { solution: 'es' }],
  ])('does not hide Overview when %s', async (_label, overrides) => {
    const { run, navigation } = setup(overrides);

    await run();

    expect(navigation.hideItemByDefault).not.toHaveBeenCalled();
  });
});
