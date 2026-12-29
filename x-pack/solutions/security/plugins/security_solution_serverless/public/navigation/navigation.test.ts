/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject, firstValueFrom, of } from 'rxjs';
import { AIChatExperience } from '@kbn/ai-assistant-common';
import { WORKFLOWS_UI_SETTING_ID } from '@kbn/workflows/common/constants';
import type { ProductLine, ProductTier } from '../../common/product';
import { mockServices } from '../common/services/__mocks__/services.mock';
import { registerSolutionNavigation } from './navigation';
import { createNavigationTree } from './navigation_tree';
import { createAiNavigationTree } from './ai_navigation/ai_navigation_tree';

jest.mock('./navigation_tree');
jest.mock('./ai_navigation/ai_navigation_tree');

const mockedCreateNavigationTree = createNavigationTree as jest.Mock;
const mockedCreateAiNavigationTree = createAiNavigationTree as jest.Mock;

const flushPromises = () => new Promise((resolve) => setImmediate(resolve));

const mockedNavTree = {};
mockedCreateNavigationTree.mockResolvedValue(mockedNavTree);
const mockedAiNavTree = {};
mockedCreateAiNavigationTree.mockReturnValue(mockedAiNavTree);

describe('Security Side Nav', () => {
  const services = mockServices;
  const initNavigationSpy = jest.spyOn(services.navigation, 'initNavigation');

  beforeEach(() => {
    jest.clearAllMocks();
    initNavigationSpy.mockReset();
    services.settings.client.get$ = jest.fn().mockImplementation((key: string) => {
      if (key === WORKFLOWS_UI_SETTING_ID) {
        return of(false);
      }

      return of(AIChatExperience.Classic);
    });
  });

  it('registers the navigation tree definition for serverless security', async () => {
    expect(initNavigationSpy).not.toHaveBeenCalled();

    await registerSolutionNavigation(services, []);

    expect(initNavigationSpy).toHaveBeenCalled();
    const [, navigationTree$] = initNavigationSpy.mock.calls[0];
    await expect(firstValueFrom(navigationTree$)).resolves.toBe(mockedNavTree);
    expect(mockedCreateNavigationTree).toHaveBeenCalledWith(
      services,
      AIChatExperience.Classic,
      false,
      false
    );
    expect(mockedCreateAiNavigationTree).not.toHaveBeenCalled();
  });

  it('registers the navigation tree definition for serverless security with AI SOC', async () => {
    expect(initNavigationSpy).not.toHaveBeenCalled();

    await registerSolutionNavigation(services, [
      {
        product_line: 'ai_soc' as ProductLine,
        product_tier: 'search_ai_lake' as ProductTier,
      },
    ]);

    expect(initNavigationSpy).toHaveBeenCalled();
    expect(mockedCreateAiNavigationTree).toHaveBeenCalledWith(
      services,
      AIChatExperience.Classic,
      false
    );
    expect(mockedCreateNavigationTree).not.toHaveBeenCalled();

    const [, navigationTree$] = initNavigationSpy.mock.calls[0];

    navigationTree$.subscribe({
      next: (value) => {
        expect(value).toBe(mockedAiNavTree);
      },
    });
  });

  it('passes Agent chat experience when settings return Agent', async () => {
    services.settings.client.get$ = jest.fn().mockImplementation((key: string) => {
      if (key === WORKFLOWS_UI_SETTING_ID) {
        return of(false);
      }

      return of(AIChatExperience.Agent);
    });

    await registerSolutionNavigation(services, []);
    await firstValueFrom(initNavigationSpy.mock.calls[0][1]);

    expect(mockedCreateNavigationTree).toHaveBeenCalledWith(
      services,
      AIChatExperience.Agent,
      false,
      false
    );
  });

  it('passes workflows UI enabled true when settings return true', async () => {
    services.settings.client.get$ = jest.fn().mockImplementation((key: string) => {
      if (key === WORKFLOWS_UI_SETTING_ID) {
        return of(true);
      }

      return of(AIChatExperience.Classic);
    });

    await registerSolutionNavigation(services, [
      {
        product_line: 'ai_soc' as ProductLine,
        product_tier: 'search_ai_lake' as ProductTier,
      },
    ]);

    expect(mockedCreateAiNavigationTree).toHaveBeenCalledWith(
      services,
      AIChatExperience.Classic,
      true
    );
  });

  it('rebuilds the navigation tree when the new navigation flag changes', async () => {
    const flag$ = new BehaviorSubject(false);
    (services.featureFlags.getBooleanValue$ as jest.Mock).mockReturnValueOnce(flag$);

    await registerSolutionNavigation(services, []);
    const [, navigationTree$] = initNavigationSpy.mock.calls[0];
    const emitted: unknown[] = [];
    navigationTree$.subscribe((tree) => emitted.push(tree));
    await flushPromises();

    expect(mockedCreateNavigationTree).toHaveBeenLastCalledWith(
      services,
      AIChatExperience.Classic,
      false,
      false
    );

    flag$.next(true);
    await flushPromises();

    expect(mockedCreateNavigationTree).toHaveBeenLastCalledWith(
      services,
      AIChatExperience.Classic,
      false,
      true
    );
    expect(emitted).toHaveLength(2);
    expect(services.securitySolution.setSolutionNavigationTree).toHaveBeenCalledTimes(2);
  });
});
