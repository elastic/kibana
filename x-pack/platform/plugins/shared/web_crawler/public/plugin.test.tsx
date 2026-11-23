/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Subject, of } from 'rxjs';
import { act, within } from '@testing-library/react';
import { coreMock, scopedHistoryMock, themeServiceMock } from '@kbn/core/public/mocks';
import type { ManagementAppMountParams } from '@kbn/management-plugin/public';
import { ManagementApp } from '@kbn/management-plugin/public';
import { managementPluginMock } from '@kbn/management-plugin/public/mocks';
import { sharePluginMock } from '@kbn/share-plugin/public/mocks';
import type { WorkflowsExtensionsPublicPluginSetup } from '@kbn/workflows-extensions/public';
import { MANAGEMENT_APP_ID, WEB_CRAWLS_PATH } from '../common/constants';
import { WebCrawlerPlugin } from './plugin';
import { createWebCrawl } from './test_utils';

const createWorkflowsExtensions = (): jest.Mocked<WorkflowsExtensionsPublicPluginSetup> => ({
  registerStepDefinition: jest.fn(),
  registerStepDefinitions: jest.fn(),
  registerTriggerDefinition: jest.fn(),
});

describe('WebCrawlerPlugin', () => {
  let core: ReturnType<typeof coreMock.createSetup>;
  let coreStart: ReturnType<typeof coreMock.createStart>;
  let management: ReturnType<typeof managementPluginMock.createSetupContract>;
  let managementApp: ManagementApp;

  const getRegisteredApp = () => {
    const registerApp = jest.mocked(management.sections.section.data.registerApp);
    expect(registerApp).toHaveBeenCalledTimes(1);
    return registerApp.mock.calls[0][0];
  };

  const createMountParams = (): jest.Mocked<ManagementAppMountParams> => {
    const theme = themeServiceMock.createStartContract();
    const element = document.createElement('div');
    document.body.appendChild(element);
    return {
      basePath: '/data/web_crawls',
      element,
      setBreadcrumbs: jest.fn(),
      history: scopedHistoryMock.create(),
      theme,
      theme$: theme.theme$,
    };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    core = coreMock.createSetup();
    coreStart = coreMock.createStart();
    core.getStartServices.mockResolvedValue([
      coreStart,
      { share: sharePluginMock.createStartContract() },
      undefined,
    ]);
    management = managementPluginMock.createSetupContract();
    jest.mocked(management.sections.section.data.registerApp).mockImplementation((args) => {
      managementApp = new ManagementApp({ ...args, basePath: '/data/web_crawls' });
      return managementApp;
    });
  });

  describe('management app', () => {
    it('registers the crawls page in the data section, without resolving the start services', () => {
      new WebCrawlerPlugin().setup(core, { management });

      expect(getRegisteredApp()).toEqual(
        expect.objectContaining({
          id: 'web_crawls',
          title: 'Web crawls',
          order: 9,
          mount: expect.any(Function),
        })
      );
      expect(core.getStartServices).not.toHaveBeenCalled();
    });

    it('mounts the crawls page with its title and breadcrumb, and unmounts it', async () => {
      coreStart.http.get.mockImplementation(async (path) =>
        String(path) === WEB_CRAWLS_PATH
          ? { crawls: [createWebCrawl({ status: 'completed', url: 'https://example.com' })] }
          : { results: [] }
      );
      const params = createMountParams();
      new WebCrawlerPlugin().setup(core, { management });
      const { mount } = getRegisteredApp();
      let unmount: () => void = () => {};

      await act(async () => {
        unmount = await mount(params);
      });

      expect(coreStart.chrome.docTitle.change).toHaveBeenCalledWith('Web crawls');
      expect(params.setBreadcrumbs).toHaveBeenCalledWith([{ text: 'Web crawls' }]);
      const page = within(params.element);
      expect(page.getByTestId('webCrawlsPage')).toBeInTheDocument();
      expect(await page.findByRole('link', { name: /https:\/\/example\.com/ })).toBeInTheDocument();

      act(() => unmount());

      expect(params.element).toBeEmptyDOMElement();
      params.element.remove();
    });
  });

  describe('workflow step', () => {
    it('sets up without the workflows extensions plugin', () => {
      const plugin = new WebCrawlerPlugin();

      expect(() => plugin.setup(core, { management })).not.toThrow();
      getRegisteredApp();
    });

    const loadStep = async (isEnabled: boolean) => {
      coreStart.featureFlags.getBooleanValue$.mockReturnValue(of(isEnabled));
      const workflowsExtensions = createWorkflowsExtensions();
      new WebCrawlerPlugin().setup(core, { management, workflowsExtensions });
      const [definitionOrLoader] = workflowsExtensions.registerStepDefinition.mock.calls[0];
      const definition = await (typeof definitionOrLoader === 'function'
        ? definitionOrLoader()
        : definitionOrLoader);
      expect(coreStart.featureFlags.getBooleanValue$).toHaveBeenCalledWith(
        'webCrawler.enabled',
        false
      );
      return definition;
    };

    it('is registered, lazily, when the feature flag is on', async () => {
      const definition = await loadStep(true);

      expect(definition?.id).toBe('webCrawl.run');
      expect(definition?.icon).toBeDefined();
    });

    it('is not registered when the feature flag is off', async () => {
      await expect(loadStep(false)).resolves.toBeUndefined();
    });
  });

  describe('feature flag', () => {
    const startPlugin = (canShow: boolean) => {
      const flag$ = new Subject<boolean>();
      coreStart.featureFlags.getBooleanValue$.mockReturnValue(flag$);
      coreStart.application.capabilities = {
        ...coreStart.application.capabilities,
        management: { data: { [MANAGEMENT_APP_ID]: canShow } },
      };
      const plugin = new WebCrawlerPlugin();
      plugin.setup(core, { management });
      const visibleIn: string[][] = [];
      getRegisteredApp().visibleIn$?.subscribe((locations) => visibleIn.push(locations));
      plugin.start(coreStart);
      return { plugin, flag$, visibleIn };
    };

    it('hides the crawls page until the flag is known to be on', () => {
      const { flag$, visibleIn } = startPlugin(true);

      expect(coreStart.featureFlags.getBooleanValue$).toHaveBeenCalledWith(
        'webCrawler.enabled',
        false
      );
      expect(managementApp.enabled).toBe(false);

      flag$.next(true);

      expect(managementApp.enabled).toBe(true);
      expect(visibleIn).toEqual([['globalSearch', 'projectSideNav']]);
    });

    it('hides the crawls page again when the flag turns off', () => {
      const { flag$, visibleIn } = startPlugin(true);

      flag$.next(true);
      flag$.next(false);

      expect(managementApp.enabled).toBe(false);
      expect(visibleIn).toEqual([['globalSearch', 'projectSideNav'], []]);
    });

    it('keeps the crawls page hidden from a user who may not see it', () => {
      const { flag$, visibleIn } = startPlugin(false);

      flag$.next(true);

      expect(managementApp.enabled).toBe(false);
      expect(visibleIn).toEqual([[]]);
    });

    it('stops following the flag when the plugin stops', () => {
      const { plugin, flag$ } = startPlugin(true);

      plugin.stop();

      expect(flag$.observed).toBe(false);
    });
  });
});
