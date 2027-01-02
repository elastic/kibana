/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { firstValueFrom, of } from 'rxjs';
import { coreMock } from '@kbn/core/public/mocks';
import { unifiedSearchPluginMock } from '@kbn/unified-search-plugin/public/mocks';
import { cloudMock } from '@kbn/cloud-plugin/public/mocks';
import { spacesPluginMock } from '@kbn/spaces-plugin/public/mocks';
import type { Space } from '@kbn/spaces-plugin/public';
import type { BuildFlavor } from '@kbn/config';
import { NavigationPublicPlugin } from './plugin';

jest.mock('rxjs', () => {
  const original = jest.requireActual('rxjs');
  return {
    ...original,
    debounceTime: () => (source: any) => source,
  };
});

const setup = ({
  buildFlavor = 'traditional',
}: {
  buildFlavor?: BuildFlavor;
} = {}) => {
  const initializerContext = coreMock.createPluginInitializerContext({}, { buildFlavor });
  const plugin = new NavigationPublicPlugin(initializerContext);

  const setChromeStyle = jest.fn();
  const coreStart = coreMock.createStart();
  const unifiedSearch = unifiedSearchPluginMock.createStartContract();
  const cloud = cloudMock.createStart();
  const spaces = spacesPluginMock.createStartContract();

  const getGlobalSetting$ = jest.fn();
  const settingsGlobalClient = {
    ...coreStart.settings.globalClient,
    get$: getGlobalSetting$,
  };
  coreStart.settings.globalClient = settingsGlobalClient;
  coreStart.chrome.setChromeStyle = setChromeStyle;

  return {
    plugin,
    coreStart,
    unifiedSearch,
    cloud,
    spaces,
    setChromeStyle,
  };
};

describe('Navigation Plugin', () => {
  it('should init navigation when active space and definition are both available', async () => {
    const { plugin, coreStart, unifiedSearch, cloud, spaces } = setup();

    spaces.getActiveSpace$ = jest
      .fn()
      .mockReturnValue(of({ solution: 'es' } as Pick<Space, 'solution'>));

    const navigationTree$ = of({ body: [] });
    const { addSolutionNavigation } = plugin.start(coreStart, { unifiedSearch, cloud, spaces });
    await new Promise((resolve) => setTimeout(resolve));

    addSolutionNavigation({
      id: 'es' as const,
      title: 'Elasticsearch',
      navigationTree$,
    });

    expect(coreStart.chrome.project.initNavigation).toHaveBeenCalledWith('es', navigationTree$);
  });

  it('should not load the active space on non authenticated pages', async () => {
    const { plugin, coreStart, unifiedSearch, cloud, spaces } = setup();

    coreStart.http.anonymousPaths.isAnonymous.mockReturnValue(true);

    const activeSpace$ = of({ solution: 'es' } as Pick<Space, 'solution'>);
    activeSpace$.pipe = jest.fn().mockReturnValue(activeSpace$);
    activeSpace$.subscribe = jest.fn().mockReturnValue(activeSpace$);
    spaces.getActiveSpace$ = jest.fn().mockReturnValue(activeSpace$);

    plugin.start(coreStart, { unifiedSearch, cloud, spaces });
    await new Promise((resolve) => setTimeout(resolve));

    expect(activeSpace$.pipe).not.toHaveBeenCalled();
    expect(activeSpace$.subscribe).not.toHaveBeenCalled();

    // Test that the activeSpace$ observable is accessed when not an anonymous path
    coreStart.http.anonymousPaths.isAnonymous.mockReturnValue(false);
    plugin.start(coreStart, { unifiedSearch, cloud, spaces });
    await new Promise((resolve) => setTimeout(resolve));

    expect(activeSpace$.pipe).toHaveBeenCalled();
    expect(activeSpace$.subscribe).toHaveBeenCalled();
  });

  describe('addSolutionNavigation()', () => {
    it('should not init navigation until active space is set', async () => {
      const { plugin, coreStart, unifiedSearch, spaces } = setup();

      const { addSolutionNavigation } = plugin.start(coreStart, {
        unifiedSearch,
        spaces,
      });
      await new Promise((resolve) => setTimeout(resolve));

      addSolutionNavigation({
        id: 'es' as const,
        title: 'Elasticsearch',
        navigationTree$: of({ body: [] }),
      });

      expect(coreStart.chrome.project.initNavigation).not.toHaveBeenCalled();
    });

    it('should init navigation when definition arrives after active space', async () => {
      const { plugin, coreStart, unifiedSearch, cloud, spaces } = setup();

      spaces.getActiveSpace$ = jest
        .fn()
        .mockReturnValue(of({ solution: 'oblt' } as Pick<Space, 'solution'>));

      const navigationTree$ = of({ body: [] });
      const { addSolutionNavigation } = plugin.start(coreStart, {
        unifiedSearch,
        cloud,
        spaces,
      });
      await new Promise((resolve) => setTimeout(resolve));

      addSolutionNavigation({
        id: 'oblt' as const,
        title: 'Observability',
        navigationTree$,
      });

      expect(coreStart.chrome.project.initNavigation).toHaveBeenCalledWith('oblt', navigationTree$);
    });
  });

  describe('initNavigation()', () => {
    it('records nav-tree links against ownerPluginId', async () => {
      const { plugin, coreStart, unifiedSearch, cloud, spaces } = setup();

      (coreStart.security.authc.getCurrentUser as jest.Mock).mockResolvedValue({
        username: 'test-user',
      });

      const navigationTree$ = of({ body: [] });
      const { initNavigation } = plugin.start(coreStart, { unifiedSearch, cloud, spaces });

      initNavigation('es', navigationTree$, 'serverlessSearch');

      expect(coreStart.chrome.project.registerNavTreeDependencies).toHaveBeenCalledWith(
        'serverlessSearch',
        navigationTree$
      );
    });

    it('forwards to chrome.project.initNavigation', async () => {
      const { plugin, coreStart, unifiedSearch, cloud, spaces } = setup();

      (coreStart.security.authc.getCurrentUser as jest.Mock).mockResolvedValue({
        username: 'test-user',
      });

      const navigationTree$ = of({ body: [] });
      const { initNavigation } = plugin.start(coreStart, { unifiedSearch, cloud, spaces });

      initNavigation('es', navigationTree$);

      expect(coreStart.chrome.project.initNavigation).toHaveBeenCalledWith('es', navigationTree$);
    });

    it('calls enableUi with the solution id when authenticated', async () => {
      const { plugin, coreStart, unifiedSearch, cloud, spaces } = setup();

      (coreStart.security.authc.getCurrentUser as jest.Mock).mockResolvedValue({
        username: 'test-user',
      });

      const enableUiSpy = jest.spyOn((plugin as any).customizationService, 'enableUi');
      const { initNavigation } = plugin.start(coreStart, { unifiedSearch, cloud, spaces });
      // start() itself may call enableUi synchronously (e.g. registering the
      // chrome handler); clear those calls so the assertion below is scoped
      // to the one triggered by initNavigation().
      enableUiSpy.mockClear();

      initNavigation('security', of({ body: [] }));

      expect(enableUiSpy).toHaveBeenCalledWith(expect.objectContaining({ solution: 'security' }));
    });

    it('skips enableUi when unauthenticated', async () => {
      const { plugin, coreStart, unifiedSearch, cloud, spaces } = setup();

      coreStart.http.anonymousPaths.isAnonymous.mockReturnValue(true);

      const enableUiSpy = jest.spyOn((plugin as any).customizationService, 'enableUi');
      const { initNavigation } = plugin.start(coreStart, { unifiedSearch, cloud, spaces });
      enableUiSpy.mockClear();

      initNavigation('security', of({ body: [] }));

      expect(enableUiSpy).not.toHaveBeenCalled();
    });

    it('ignores a different solution id after the active solution is claimed', async () => {
      const { plugin, coreStart, unifiedSearch, cloud, spaces } = setup();

      spaces.getActiveSpace$ = jest
        .fn()
        .mockReturnValue(of({ solution: 'es' } as Pick<Space, 'solution'>));
      spaces.isSolutionViewEnabled = true;

      const esTree$ = of({ body: [] });
      const { addSolutionNavigation, initNavigation } = plugin.start(coreStart, {
        unifiedSearch,
        cloud,
        spaces,
      });
      await new Promise((resolve) => setTimeout(resolve));

      addSolutionNavigation({
        id: 'es' as const,
        title: 'Elasticsearch',
        navigationTree$: esTree$,
      });
      expect(coreStart.chrome.project.initNavigation).toHaveBeenCalledWith('es', esTree$);
      (coreStart.chrome.project.initNavigation as jest.Mock).mockClear();

      const loggerError = jest.spyOn((plugin as any).initializerContext.logger.get(), 'error');
      initNavigation('security', of({ body: [] }));

      expect(coreStart.chrome.project.initNavigation).not.toHaveBeenCalled();
      expect(loggerError).toHaveBeenCalledWith(
        expect.stringContaining('already initialized with solution "es"')
      );
    });
  });

  describe('set Chrome style', () => {
    it('should set the Chrome style to "classic" when spaces plugin is not available', async () => {
      const { plugin, coreStart, unifiedSearch, cloud } = setup();

      plugin.start(coreStart, { unifiedSearch, cloud });
      await new Promise((resolve) => setTimeout(resolve));
      expect(coreStart.chrome.setChromeStyle).toHaveBeenCalledWith('classic');
    });

    it('should set the Chrome style to "classic" when active space solution is "classic"', async () => {
      const { plugin, coreStart, unifiedSearch, cloud, spaces } = setup();

      // Spaces plugin is available but activeSpace is undefined
      spaces.getActiveSpace$ = jest.fn().mockReturnValue(of(undefined));
      plugin.start(coreStart, { unifiedSearch, cloud, spaces });
      await new Promise((resolve) => setTimeout(resolve));
      expect(coreStart.chrome.setChromeStyle).toHaveBeenCalledWith('classic');

      // Spaces plugin is available and activeSpace has solution "classic"
      coreStart.chrome.setChromeStyle.mockReset();
      spaces.getActiveSpace$ = jest
        .fn()
        .mockReturnValue(of({ solution: 'classic' } as Pick<Space, 'solution'>));
      plugin.start(coreStart, { unifiedSearch, cloud, spaces });
      await new Promise((resolve) => setTimeout(resolve));
      expect(coreStart.chrome.setChromeStyle).toHaveBeenCalledWith('classic');
    });

    it('should NOT set the Chrome style when on serverless', async () => {
      const { plugin, coreStart, unifiedSearch, cloud } = setup({ buildFlavor: 'serverless' });

      plugin.start(coreStart, { unifiedSearch, cloud });
      await new Promise((resolve) => setTimeout(resolve));
      expect(coreStart.chrome.setChromeStyle).not.toHaveBeenCalled();
    });

    it('should set the Chrome style to "project" for every known solution type', async () => {
      const { plugin, coreStart, unifiedSearch, cloud, spaces } = setup();

      for (const solution of ['oblt', 'es', 'security']) {
        spaces.getActiveSpace$ = jest
          .fn()
          .mockReturnValue(of({ solution } as Pick<Space, 'solution'>));
        plugin.start(coreStart, { unifiedSearch, cloud, spaces });
        await new Promise((resolve) => setTimeout(resolve));
        expect(coreStart.chrome.setChromeStyle).toHaveBeenCalledWith('project');
        coreStart.chrome.setChromeStyle.mockReset();
      }

      spaces.getActiveSpace$ = jest.fn().mockReturnValue(of({ solution: 'unknown' }));
      plugin.start(coreStart, { unifiedSearch, cloud, spaces });
      await new Promise((resolve) => setTimeout(resolve));
      expect(coreStart.chrome.setChromeStyle).toHaveBeenCalledWith('classic');
    });
  });

  describe('isSolutionNavEnabled$', () => {
    it('should be off if spaces plugin not available', async () => {
      const { plugin, coreStart, unifiedSearch } = setup();

      const { isSolutionNavEnabled$ } = plugin.start(coreStart, {
        unifiedSearch,
      });
      await new Promise((resolve) => setTimeout(resolve));

      const isEnabled = await firstValueFrom(isSolutionNavEnabled$);
      expect(isEnabled).toBe(false);
    });

    it('should be off if spaces plugin `isSolutionViewEnabled` = false', async () => {
      const { plugin, coreStart, unifiedSearch, spaces } = setup();
      spaces.getActiveSpace$ = jest
        .fn()
        .mockReturnValue(of({ solution: 'es' } as Pick<Space, 'solution'>));

      spaces.isSolutionViewEnabled = false;

      const { isSolutionNavEnabled$ } = plugin.start(coreStart, {
        unifiedSearch,
        spaces,
      });
      await new Promise((resolve) => setTimeout(resolve));

      const isEnabled = await firstValueFrom(isSolutionNavEnabled$);
      expect(isEnabled).toBe(false);
    });

    it('should be off if space solution is "classic" or "undefined"', async () => {
      const { plugin, coreStart, unifiedSearch, cloud, spaces } = setup();

      {
        spaces.getActiveSpace$ = jest
          .fn()
          .mockReturnValue(of({ solution: undefined } as Pick<Space, 'solution'>));

        const { isSolutionNavEnabled$ } = plugin.start(coreStart, {
          unifiedSearch,
          cloud,
          spaces,
        });
        await new Promise((resolve) => setTimeout(resolve));

        const isEnabled = await firstValueFrom(isSolutionNavEnabled$);
        expect(isEnabled).toBe(false);
      }

      {
        spaces.getActiveSpace$ = jest
          .fn()
          .mockReturnValue(of({ solution: 'classic' } as Pick<Space, 'solution'>));

        const { isSolutionNavEnabled$ } = plugin.start(coreStart, {
          unifiedSearch,
          cloud,
          spaces,
        });
        await new Promise((resolve) => setTimeout(resolve));

        const isEnabled = await firstValueFrom(isSolutionNavEnabled$);
        expect(isEnabled).toBe(false);
      }
    });

    it('should be on if space solution is set', async () => {
      const { plugin, coreStart, unifiedSearch, cloud, spaces } = setup();

      spaces.getActiveSpace$ = jest
        .fn()
        .mockReturnValue(of({ solution: 'es' } as Pick<Space, 'solution'>));

      const { isSolutionNavEnabled$ } = plugin.start(coreStart, {
        unifiedSearch,
        cloud,
        spaces,
      });
      await new Promise((resolve) => setTimeout(resolve));

      const isEnabled = await firstValueFrom(isSolutionNavEnabled$);
      expect(isEnabled).toBe(true);
    });

    it('on serverless flag must be disabled', async () => {
      const { plugin, coreStart, unifiedSearch, cloud } = setup({ buildFlavor: 'serverless' });

      const { isSolutionNavEnabled$ } = plugin.start(coreStart, {
        unifiedSearch,
        cloud,
      });
      await new Promise((resolve) => setTimeout(resolve));

      const isEnabled = await firstValueFrom(isSolutionNavEnabled$);
      expect(isEnabled).toBe(false);
    });
  });

  describe('hideItemByDefault()', () => {
    /** Nothing stored yet, and a nav whose default order holds the item. */
    const mockNavForHide = (coreStart: ReturnType<typeof setup>['coreStart']) => {
      (coreStart.http.get as jest.Mock).mockResolvedValue({ value: undefined });
      (coreStart.chrome.project.getNavigation$ as jest.Mock).mockReturnValue(
        of({ renderableNodes: [], overflowItemIds: [], defaultItemIds: ['a'] })
      );
    };

    const startStateful = (solution: string, { isSolutionViewEnabled = true } = {}) => {
      const { plugin, coreStart, unifiedSearch, cloud, spaces } = setup();
      mockNavForHide(coreStart);
      spaces.isSolutionViewEnabled = isSolutionViewEnabled;
      spaces.getActiveSpace$ = jest
        .fn()
        .mockReturnValue(of({ solution } as Pick<Space, 'solution'>));
      const contract = plugin.start(coreStart, { unifiedSearch, cloud, spaces });
      return { contract, coreStart };
    };

    it('hides the item in a space with a solution view', async () => {
      const { contract } = startStateful('oblt');

      await expect(contract.hideItemByDefault('a')).resolves.toBe('hidden');
    });

    it('skips without writing in a space with the classic nav', async () => {
      const { contract, coreStart } = startStateful('classic');

      await expect(contract.hideItemByDefault('a')).resolves.toBe('skipped');
      expect(coreStart.userStorage.set).not.toHaveBeenCalled();
    });

    it('skips without writing when solution views are disabled', async () => {
      const { contract, coreStart } = startStateful('oblt', { isSolutionViewEnabled: false });

      await expect(contract.hideItemByDefault('a')).resolves.toBe('skipped');
      expect(coreStart.userStorage.set).not.toHaveBeenCalled();
    });

    it('hides the item on Serverless once the solution registers its navigation', async () => {
      const { plugin, coreStart, unifiedSearch, cloud } = setup({ buildFlavor: 'serverless' });
      mockNavForHide(coreStart);
      (coreStart.security.authc.getCurrentUser as jest.Mock).mockResolvedValue({
        username: 'test-user',
      });
      const contract = plugin.start(coreStart, { unifiedSearch, cloud });

      contract.initNavigation('oblt', of({ body: [] }));

      await expect(contract.hideItemByDefault('a')).resolves.toBe('hidden');
    });
  });
});
