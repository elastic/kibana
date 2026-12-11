/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import type { SharePluginStart } from '@kbn/share-plugin/public';
import { getCtaHref, navigateToCta } from './open_cta';

const cta = {
  link: '/app/management/data/inference_endpoints',
  linkText: 'Manage inference endpoints',
  locator: { id: 'SEARCH_INFERENCE_ENDPOINTS', params: { tab: 'deployed' } },
};

const createLocators = (registered: boolean) => {
  const navigate = jest.fn().mockResolvedValue(undefined);
  const getUrl = jest.fn().mockResolvedValue('/app/management/model_settings');
  const locators = {
    get: jest.fn((id: string) =>
      registered && id === cta.locator.id ? { navigate, getUrl } : undefined
    ),
  } as unknown as SharePluginStart['url']['locators'];
  return { locators, navigate, getUrl };
};

describe('call-to-action navigation', () => {
  it('resolves and follows a registered locator', async () => {
    const core = coreMock.createStart();
    const { locators, navigate, getUrl } = createLocators(true);
    const prepend = jest.fn((path: string) => path);

    await expect(getCtaHref(cta, locators, prepend)).resolves.toBe(
      '/app/management/model_settings'
    );
    expect(getUrl).toHaveBeenCalledWith({ tab: 'deployed' });

    await expect(navigateToCta(cta, locators, core.application, prepend)).resolves.toBe(true);
    expect(navigate).toHaveBeenCalledWith({ tab: 'deployed' });
    expect(core.application.navigateToUrl).not.toHaveBeenCalled();
  });

  it('falls back to the internal path when the locator is not registered', async () => {
    const core = coreMock.createStart();
    const { locators } = createLocators(false);
    const prepend = (path: string) => `/kbn${path}`;

    await expect(getCtaHref(cta, locators, prepend)).resolves.toBe(
      '/kbn/app/management/data/inference_endpoints'
    );
    await expect(navigateToCta(cta, locators, core.application, prepend)).resolves.toBe(true);
    expect(core.application.navigateToUrl).toHaveBeenCalledWith(
      '/kbn/app/management/data/inference_endpoints'
    );
  });
});
