/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { licensingMock } from '@kbn/licensing-plugin/public/mocks';
import { coreMock } from '@kbn/core/public/mocks';
import { AppStatus, type AppDeepLink, type AppUpdater } from '@kbn/core/public';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import type { SharePluginStart } from '@kbn/share-plugin/public';
import { agentBuilderMocks } from '@kbn/agent-builder-plugin/public/mocks';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import type { SolutionView } from '@kbn/spaces-plugin/common';
import { spacesPluginMock } from '@kbn/spaces-plugin/public/mocks';
import { workflowsExtensionsMock } from '@kbn/workflows-extensions/public/mocks';
import {
  BehaviorSubject,
  EMPTY,
  Subject,
  filter,
  firstValueFrom,
  map,
  type Observable,
} from 'rxjs';
import { ALERTZERO_ENABLED_SETTING_ID } from '@kbn/alertzero-common';
import type { AlertZeroClientConfig } from './types';
import { AlertZeroPublicPlugin } from './plugin';

jest.mock('./application', () => ({ renderApp: jest.fn(() => jest.fn()) }));

const createLicensing = () => ({
  ...licensingMock.createStart(),
  license$: new BehaviorSubject(
    licensingMock.createLicense({ license: { type: 'enterprise', status: 'active' } })
  ),
});

const createSpaces = (solution?: SolutionView) => {
  const spaces = spacesPluginMock.createStartContract();
  spaces.getActiveSpace.mockResolvedValue({
    id: DEFAULT_SPACE_ID,
    name: 'Default',
    disabledFeatures: [],
    ...(solution && { solution }),
  });
  return spaces;
};

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0));

const createConfig = (overrides: Partial<AlertZeroClientConfig> = {}): AlertZeroClientConfig => ({
  enabled: false,
  ...overrides,
});

const createContext = (
  config: AlertZeroClientConfig,
  buildFlavor: 'traditional' | 'serverless' = 'traditional'
) =>
  coreMock.createPluginInitializerContext(config, {
    buildFlavor,
  }) as unknown as ConstructorParameters<typeof AlertZeroPublicPlugin>[0];

/** `coreMock` returns a plain jest mock for `get$`; wire it to the setting under test. */
const withSetting = (
  core: ReturnType<typeof coreMock.createStart>,
  setting$: Observable<boolean>
) => {
  (core.uiSettings.get$ as jest.Mock).mockImplementation((id: string) => {
    if (id !== ALERTZERO_ENABLED_SETTING_ID) {
      throw new Error(`Unexpected uiSetting read: ${id}`);
    }
    return setting$;
  });
  core.application.capabilities = {
    ...core.application.capabilities,
    alertzero: { show: true, write: true },
  };
  return core;
};

describe('AlertZeroPublicPlugin app registration', () => {
  const setupPlugin = (
    setting$: Observable<boolean>,
    enabled = true,
    buildFlavor: 'traditional' | 'serverless' = 'traditional'
  ) => {
    const plugin = new AlertZeroPublicPlugin(createContext(createConfig({ enabled }), buildFlavor));
    const coreSetup = coreMock.createSetup();
    const coreStart = withSetting(coreMock.createStart(), setting$);
    coreSetup.getStartServices.mockResolvedValue([coreStart, {}, {}] as never);

    plugin.setup(
      coreSetup as never,
      {
        workflowsExtensions: workflowsExtensionsMock.createSetup(),
      } as never
    );

    return { coreSetup, plugin, coreStart };
  };

  it('does not register the browser app when the deployment kill switch is off', () => {
    const { coreSetup } = setupPlugin(new BehaviorSubject(true), false);

    expect(coreSetup.application.register).not.toHaveBeenCalled();
  });

  it('registers the browser app as inaccessible so core strips its nav and deep links', () => {
    const { coreSetup } = setupPlugin(new BehaviorSubject(false));

    expect(coreSetup.application.register).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'alertzero',
        appRoute: '/app/alertzero',
        status: AppStatus.inaccessible,
      })
    );
  });

  // Home, Escalations, Watches and Trails, in nav order. Trails has no capability gate of its own.
  const expectAlertZeroDeepLinks = (deepLinks: AppDeepLink[] | undefined) => {
    expect(deepLinks?.map(({ id }) => id)).toEqual(['home', 'escalations', 'watches', 'trails']);
    expect(deepLinks?.find(({ id }) => id === 'trails')).toMatchObject({
      id: 'trails',
      path: '/trails',
      visibleIn: ['globalSearch', 'classicSideNav', 'projectSideNav'],
    });
  };

  // updater$ is a Subject driven by start(); filter out deep-link-only emissions (no status)
  const statusUpdates$ = (updater$: Observable<AppUpdater>) =>
    updater$.pipe(
      map((fn) => fn({} as never)?.status),
      filter((s): s is AppStatus => s !== undefined)
    );

  const nextStatus = async (setting$: Observable<boolean>) => {
    const { coreSetup, plugin, coreStart } = setupPlugin(setting$);
    const { updater$ } = (coreSetup.application.register as jest.Mock).mock.calls[0][0] as {
      updater$: Observable<AppUpdater>;
    };
    const firstStatus = firstValueFrom(statusUpdates$(updater$));
    plugin.start(
      coreStart as never,
      {
        licensing: createLicensing(),
        spaces: createSpaces('security'),
        agenticInvestigations: {},
        proposals: {},
        agentBuilder: agentBuilderMocks.createStart(),
      } as never
    );
    return firstStatus;
  };

  it('flips the app to accessible while the setting is on', async () => {
    expect(await nextStatus(new BehaviorSubject(true))).toBe(AppStatus.accessible);
  });

  it('keeps the app inaccessible while the setting is off', async () => {
    expect(await nextStatus(new BehaviorSubject(false))).toBe(AppStatus.inaccessible);
  });

  it.each([true, false])(
    'updates navigation for read access = %s without removing the URL gate',
    async (canRead) => {
      const { coreSetup, plugin, coreStart } = setupPlugin(new BehaviorSubject(true));
      coreStart.application.capabilities = {
        ...coreStart.application.capabilities,
        alertzero: { show: canRead, write: false },
        proposals: { showProposals: false },
      };
      const { updater$ } = coreSetup.application.register.mock.calls[0][0];
      if (!updater$) throw new Error('Missing application updater');
      const nextUpdate = firstValueFrom(updater$.pipe(map((update) => update({} as never))));
      plugin.start(coreStart, { licensing: createLicensing(), spaces: createSpaces('security') });
      const update = await nextUpdate;
      expect(update?.status).toBe(AppStatus.accessible);
      expect(update?.visibleIn).toEqual(canRead ? ['projectSideNav', 'globalSearch'] : []);
      if (canRead) {
        expectAlertZeroDeepLinks(update?.deepLinks);
      } else {
        expect(update?.deepLinks).toEqual([]);
      }
      plugin.stop();
    }
  );

  it('hides navigation until a valid Enterprise license arrives and on later downgrades', async () => {
    const { coreSetup, plugin, coreStart } = setupPlugin(new BehaviorSubject(true));
    const { updater$ } = coreSetup.application.register.mock.calls[0][0];
    if (!updater$) throw new Error('Missing application updater');
    const onUpdate = jest.fn();
    const subscription = updater$.pipe(map((update) => update({} as never))).subscribe(onUpdate);
    const license$ = new Subject<ReturnType<typeof licensingMock.createLicense>>();
    plugin.start(coreStart, {
      licensing: { ...createLicensing(), license$ },
      spaces: createSpaces('security'),
    });
    await flushPromises();

    expect(onUpdate).toHaveBeenLastCalledWith({
      status: AppStatus.accessible,
      visibleIn: [],
      deepLinks: [],
    });

    for (const license of [
      { type: 'basic', status: 'active', visible: false },
      { type: 'enterprise', status: 'active', visible: true },
      { type: 'enterprise', status: 'expired', visible: false },
      { type: 'enterprise', status: 'active', visible: true },
    ] as const) {
      license$.next(licensingMock.createLicense({ license }));
      expect(onUpdate).toHaveBeenLastCalledWith({
        status: AppStatus.accessible,
        visibleIn: license.visible ? ['projectSideNav', 'globalSearch'] : [],
        deepLinks: license.visible ? expect.any(Array) : [],
      });
      if (license.visible) expectAlertZeroDeepLinks(onUpdate.mock.lastCall?.[0].deepLinks);
    }
    subscription.unsubscribe();
    plugin.stop();
  });

  it('updates navigation when Serverless tier eligibility changes while preserving direct URLs', () => {
    const { coreSetup, plugin, coreStart } = setupPlugin(
      new BehaviorSubject(true),
      true,
      'serverless'
    );
    const { updater$ } = coreSetup.application.register.mock.calls[0][0];
    if (!updater$) throw new Error('Missing application updater');
    const onUpdate = jest.fn();
    const subscription = updater$.pipe(map((update) => update({} as never))).subscribe(onUpdate);
    const contract = plugin.start(coreStart, {
      licensing: createLicensing(),
      spaces: createSpaces('security'),
    });

    expect(onUpdate).toHaveBeenLastCalledWith({
      status: AppStatus.accessible,
      visibleIn: [],
      deepLinks: [],
    });
    contract.setServerlessTierAvailable(true);
    expect(onUpdate).toHaveBeenLastCalledWith({
      status: AppStatus.accessible,
      visibleIn: ['projectSideNav', 'globalSearch'],
      deepLinks: expect.any(Array),
    });
    expectAlertZeroDeepLinks(onUpdate.mock.lastCall?.[0].deepLinks);
    contract.setServerlessTierAvailable(false);
    expect(onUpdate).toHaveBeenLastCalledWith({
      status: AppStatus.accessible,
      visibleIn: [],
      deepLinks: [],
    });
    subscription.unsubscribe();
    plugin.stop();
  });

  it('tracks later changes to the setting without a page reload', async () => {
    const setting$ = new BehaviorSubject(false);
    const { coreSetup, plugin, coreStart } = setupPlugin(setting$);
    const { updater$ } = (coreSetup.application.register as jest.Mock).mock.calls[0][0] as {
      updater$: Observable<AppUpdater>;
    };

    const statuses: AppStatus[] = [];
    const subscription = statusUpdates$(updater$).subscribe((s) => statuses.push(s));
    plugin.start(
      coreStart as never,
      {
        licensing: createLicensing(),
        spaces: createSpaces('security'),
        agenticInvestigations: {},
        proposals: {},
        agentBuilder: agentBuilderMocks.createStart(),
      } as never
    );
    await flushPromises();
    setting$.next(true);
    subscription.unsubscribe();

    expect(statuses).toEqual([AppStatus.inaccessible, AppStatus.accessible]);
  });

  const startWithSpace = async (spaces: ReturnType<typeof createSpaces>, setting = true) => {
    const { coreSetup, plugin, coreStart } = setupPlugin(new BehaviorSubject(setting));
    const { updater$ } = coreSetup.application.register.mock.calls[0][0];
    if (!updater$) throw new Error('Missing application updater');
    const onUpdate = jest.fn();
    const subscription = updater$.pipe(map((update) => update({} as never))).subscribe(onUpdate);
    plugin.start(coreStart, { licensing: createLicensing(), spaces });
    await flushPromises();
    return { onUpdate, plugin, subscription };
  };

  it.each([['classic' as const], [undefined]])(
    'shows navigation in a Classic space (%s) when the setting is on',
    async (solution) => {
      const { onUpdate, plugin, subscription } = await startWithSpace(createSpaces(solution));

      expect(onUpdate).toHaveBeenLastCalledWith({
        status: AppStatus.accessible,
        visibleIn: ['projectSideNav', 'globalSearch'],
        deepLinks: expect.any(Array),
      });
      expectAlertZeroDeepLinks(onUpdate.mock.lastCall?.[0].deepLinks);
      subscription.unsubscribe();
      plugin.stop();
    }
  );

  describe('in an unsupported space', () => {
    it.each([[createSpaces('oblt')], [createSpaces('es')]])(
      'keeps the app accessible but hides navigation when the setting is on',
      async (spaces) => {
        const { onUpdate, plugin, subscription } = await startWithSpace(spaces);

        expect(onUpdate).toHaveBeenLastCalledWith({
          status: AppStatus.accessible,
          visibleIn: [],
          deepLinks: [],
        });
        subscription.unsubscribe();
        plugin.stop();
      }
    );

    it('keeps the app accessible but hides navigation when the setting is off', async () => {
      const { onUpdate, plugin, subscription } = await startWithSpace(createSpaces('oblt'), false);

      expect(onUpdate).toHaveBeenLastCalledWith({
        status: AppStatus.accessible,
        visibleIn: [],
        deepLinks: [],
      });
      subscription.unsubscribe();
      plugin.stop();
    });

    it('keeps the app accessible but hides navigation when the space cannot be read', async () => {
      const spaces = createSpaces();
      spaces.getActiveSpace.mockRejectedValue(new Error('space not found'));
      const { onUpdate, plugin, subscription } = await startWithSpace(spaces);

      expect(onUpdate).toHaveBeenLastCalledWith({
        status: AppStatus.accessible,
        visibleIn: [],
        deepLinks: [],
      });
      subscription.unsubscribe();
      plugin.stop();
    });

    it('does not register the attachment UI', async () => {
      const plugin = new AlertZeroPublicPlugin(createContext(createConfig({ enabled: true })));
      const agentBuilder = agentBuilderMocks.createStart();

      plugin.start(withSetting(coreMock.createStart(), new BehaviorSubject(true)), {
        licensing: createLicensing(),
        spaces: createSpaces('oblt'),
        agenticInvestigations: {},
        proposals: {},
        agentBuilder,
      } as never);
      await flushPromises();

      expect(agentBuilder.attachments.addAttachmentType).not.toHaveBeenCalled();
      plugin.stop();
    });
  });
});

describe('AlertZeroPublicPlugin workflow step registration', () => {
  const setupPlugin = (enabled: boolean) => {
    const plugin = new AlertZeroPublicPlugin(createContext(createConfig({ enabled })));
    const workflowsExtensions = workflowsExtensionsMock.createSetup();

    plugin.setup(coreMock.createSetup() as never, { workflowsExtensions } as never);

    return workflowsExtensions;
  };

  it('registers the AlertZero steps so the workflows editor knows them', () => {
    const { registerStepDefinitions } = setupPlugin(true);

    expect(registerStepDefinitions).toHaveBeenCalledTimes(1);
  });

  it('registers no step when the deployment kill switch is off', () => {
    const { registerStepDefinition, registerStepDefinitions } = setupPlugin(false);

    expect(registerStepDefinition).not.toHaveBeenCalled();
    expect(registerStepDefinitions).not.toHaveBeenCalled();
  });
});

describe('AlertZeroPublicPlugin UI telemetry registration', () => {
  const setupPlugin = (enabled: boolean) => {
    const plugin = new AlertZeroPublicPlugin(createContext(createConfig({ enabled })));
    const coreSetup = coreMock.createSetup();
    coreSetup.getStartServices.mockResolvedValue([coreMock.createStart(), {}, {}] as never);

    plugin.setup(
      coreSetup as never,
      {
        workflowsExtensions: workflowsExtensionsMock.createSetup(),
      } as never
    );

    const registeredEventTypes = () =>
      (coreSetup.analytics.registerEventType as jest.Mock).mock.calls.map(
        ([{ eventType }]) => eventType
      );
    const mount = async () => {
      const [[{ mount: mountApp }]] = (coreSetup.application.register as jest.Mock).mock.calls;
      await mountApp({} as never);
    };

    return { mount, registeredEventTypes };
  };

  it('registers no UI event in setup, which keeps their schemas out of the page-load bundle', () => {
    const { registeredEventTypes } = setupPlugin(true);

    expect(registeredEventTypes()).toEqual([]);
  });

  it('registers the four AlertZero UI events when the app first mounts', async () => {
    const { mount, registeredEventTypes } = setupPlugin(true);

    await mount();

    expect(registeredEventTypes()).toEqual([
      'alertzero_ui_home_opened',
      'alertzero_ui_queue_filtered',
      'alertzero_ui_brief_card_clicked',
      'alertzero_ui_error_shown',
    ]);
  });

  it('registers them once, however often the app mounts', async () => {
    const { mount, registeredEventTypes } = setupPlugin(true);

    await mount();
    await mount();

    expect(registeredEventTypes()).toHaveLength(4);
  });

  it('registers no UI event when the deployment kill switch is off', () => {
    const { registeredEventTypes } = setupPlugin(false);

    expect(registeredEventTypes()).toEqual([]);
  });
});

describe('AlertZeroPublicPlugin conversation template UI registration', () => {
  it('leaves the investigation and escalation template UI to the agenticInvestigations plugin', () => {
    const plugin = new AlertZeroPublicPlugin(createContext(createConfig({ enabled: true })));
    const agentBuilder = agentBuilderMocks.createStart();

    plugin.start(withSetting(coreMock.createStart(), new BehaviorSubject(true)), {
      licensing: createLicensing(),
      spaces: createSpaces('security'),
      agenticInvestigations: {},
      proposals: {},
      agentBuilder,
    } as never);

    expect(agentBuilder.conversationTemplates.registerTemplateUIDefinition).not.toHaveBeenCalled();
    expect(agentBuilder.conversationTemplates.registerTab).not.toHaveBeenCalled();
  });
});

describe('AlertZeroPublicPlugin Serverless entitlement', () => {
  // The attachment registrar uses `await import(...)`, so let it settle before asserting.
  const flushRegistration = () => new Promise((resolve) => setTimeout(resolve, 0));

  it.each([true, false])(
    'uses tier entitlement independently of license availability (%s)',
    async (hasLicense) => {
      const context = coreMock.createPluginInitializerContext(createConfig({ enabled: true }), {
        buildFlavor: 'serverless',
      });
      const plugin = new AlertZeroPublicPlugin(context);
      const core = withSetting(coreMock.createStart(), new BehaviorSubject(true));
      const agentBuilder = agentBuilderMocks.createStart();
      const contract = plugin.start(core, {
        licensing: hasLicense ? createLicensing() : { ...createLicensing(), license$: EMPTY },
        agentBuilder,
        agenticInvestigations: {
          registerImpactEntityOpener: jest.fn(),
          registerInvestigationOverviewCallout: jest.fn(() => jest.fn()),
          InvestigationCard: () => null,
        },
        proposals: {},
      });
      await flushRegistration();
      expect(agentBuilder.attachments.addAttachmentType).not.toHaveBeenCalled();
      contract.setServerlessTierAvailable(true);
      await flushRegistration();
      expect(agentBuilder.attachments.addAttachmentType).toHaveBeenCalled();
      plugin.stop();
    }
  );
});

describe('AlertZeroPublicPlugin attachment UI registration', () => {
  // The registrars use `await import(...)` to keep these renderers out of the initial
  // bundle, so registration is still a floating promise; let it settle before asserting.
  const flushRegistration = () => new Promise((resolve) => setTimeout(resolve, 0));

  const startPlugin = ({
    enabled = true,
    basePath,
    share,
  }: {
    enabled?: boolean;
    basePath?: string;
    share?: SharePluginStart;
  } = {}) => {
    const plugin = new AlertZeroPublicPlugin(createContext(createConfig({ enabled })));
    const agentBuilder = agentBuilderMocks.createStart();
    const core = withSetting(coreMock.createStart(), new BehaviorSubject(true));
    if (basePath !== undefined) {
      // `getSpaceIdFromPath` reads the space from what follows `serverBasePath`, so the two
      // must differ the way they do in a real non-default space.
      const mockBasePath = httpServiceMock.createBasePath({ serverBasePath: '' });
      mockBasePath.get.mockReturnValue(basePath);
      // The core start mock types this as the concrete `BasePath` class, but the plugin only
      // reads the `IBasePath` surface the mock implements.
      core.http.basePath = mockBasePath as unknown as typeof core.http.basePath;
    }

    plugin.start(core, {
      licensing: createLicensing(),
      spaces: createSpaces('security'),
      agenticInvestigations: {},
      proposals: {},
      agentBuilder,
      share,
    } as never);

    return agentBuilder;
  };

  it('registers the Hunt Watch attachment types', async () => {
    const { attachments } = startPlugin();
    await flushRegistration();

    expect(attachments.addAttachmentType).toHaveBeenCalledTimes(2);
    expect(attachments.addAttachmentType.mock.calls.map(([type]) => type).sort()).toEqual([
      'security.significant_security_event',
      'security.threat',
    ]);
  });

  it('derives the space id from the base path so registration never waits on a round trip', async () => {
    // A non-default space is carried by the base path as `/s/<id>`, and that id scopes the
    // SSE's alerts lookup (every alert ref is pinned to the *current* space's alerts alias,
    // never its persisted `index` — see `buildSignificantSecurityEventActionButtons`), so
    // assert it reaches the ES|QL the action button is built from.
    const locator = { getRedirectUrl: jest.fn().mockReturnValue('/app/discover#/?x=1') };
    const share = {
      url: { locators: { get: jest.fn().mockReturnValue(locator) } },
    } as unknown as SharePluginStart;

    const { attachments } = startPlugin({ basePath: '/s/soc', share });
    await flushRegistration();

    const [, sseDefinition] =
      attachments.addAttachmentType.mock.calls.find(
        ([type]) => type === 'security.significant_security_event'
      ) ?? [];
    sseDefinition?.getActionButtons?.({
      attachment: {
        id: 'a-1',
        type: 'security.significant_security_event',
        data: {
          title: 'Suspicious lateral movement',
          severity: 'high',
          confidence: 0.8,
          status: 'open',
          source_watch: 'watch-1',
          capability: 'lateral-movement-detector',
          run_id: 'run-1',
          report_id: 'ti-report-1',
          security_knowledge_indicators: [],
          entities: [],
          timeline: [],
          hypothesis_tested: 'hyp',
          evidence_for: [],
          evidence_against: [],
          evaluation_record_ref: 'eval-1',
          alerts: [{ alert_id: 'alert-1', index: '.alerts-security.alerts-other' }],
        },
      },
    } as never);

    expect(locator.getRedirectUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        query: expect.objectContaining({
          esql: expect.stringContaining('.alerts-security.alerts-soc'),
        }),
      })
    );
  });

  it('registers nothing when disabled', async () => {
    const { attachments } = startPlugin({ enabled: false });
    await flushRegistration();

    expect(attachments.addAttachmentType).not.toHaveBeenCalled();
  });
});

describe('AlertZeroPublicPlugin openTrailFlyout', () => {
  /**
   * Imports the plugin module afresh with a spy for the flyout host: `hostLoaded` counts how often
   * the host's module is evaluated, so a static import from the plugin shows up before any call.
   */
  const startPlugin = async ({ enabled = true }: { enabled?: boolean } = {}) => {
    const hostLoaded = jest.fn();
    const mountTrailFlyout = jest.fn(() => ({ unmount: jest.fn() }));
    let FreshPlugin = AlertZeroPublicPlugin;
    await jest.isolateModulesAsync(async () => {
      jest.doMock('./pages/trails/open_trail_flyout', () => {
        hostLoaded();
        return { mountTrailFlyout };
      });
      ({ AlertZeroPublicPlugin: FreshPlugin } = await import('./plugin'));
    });
    const plugin = new FreshPlugin(createContext(createConfig({ enabled })));
    const coreStart = withSetting(coreMock.createStart(), new BehaviorSubject(true));
    const startDeps = { licensing: createLicensing(), spaces: createSpaces('security') };
    const contract = plugin.start(coreStart as never, startDeps as never);
    return { plugin, contract, coreStart, startDeps, hostLoaded, mountTrailFlyout };
  };

  // The plugin loads the host outside the isolation, so a registry entry of an earlier test must go.
  beforeEach(() => {
    jest.resetModules();
  });

  afterEach(() => {
    jest.dontMock('./pages/trails/open_trail_flyout');
  });

  it('keeps the flyout UI out of the plugin: its code loads on the first call, not before', async () => {
    const { contract, coreStart, startDeps, hostLoaded, mountTrailFlyout } = await startPlugin();
    expect(hostLoaded).not.toHaveBeenCalled();
    expect(mountTrailFlyout).not.toHaveBeenCalled();

    const handle = contract.openTrailFlyout({ alertId: 'alert-1' });
    expect(typeof handle.close).toBe('function');
    await flushPromises();

    expect(hostLoaded).toHaveBeenCalledTimes(1);
    expect(mountTrailFlyout).toHaveBeenCalledWith(
      expect.objectContaining({ core: coreStart, startDeps, alertId: 'alert-1' })
    );
  });

  it('is the same function on every read of the contract and every start', async () => {
    const { plugin, contract, coreStart, startDeps } = await startPlugin();
    const second = plugin.start(coreStart as never, startDeps as never);

    expect(contract.openTrailFlyout).toBe(contract.openTrailFlyout);
    expect(second.openTrailFlyout).toBe(contract.openTrailFlyout);
  });

  it('closes the first flyout when a second one opens', async () => {
    const { contract, mountTrailFlyout } = await startPlugin();
    contract.openTrailFlyout({ alertId: 'alert-1' });
    await flushPromises();
    const [{ value: first }] = mountTrailFlyout.mock.results;

    contract.openTrailFlyout({ alertId: 'alert-2' });
    await flushPromises();

    expect(first.unmount).toHaveBeenCalledTimes(1);
    expect(mountTrailFlyout).toHaveBeenCalledTimes(2);
  });

  it('opens nothing when AlertZero is disabled', async () => {
    const { contract, hostLoaded, mountTrailFlyout } = await startPlugin({ enabled: false });

    const handle = contract.openTrailFlyout({ alertId: 'alert-1' });
    await flushPromises();
    handle.close();

    expect(hostLoaded).not.toHaveBeenCalled();
    expect(mountTrailFlyout).not.toHaveBeenCalled();
  });
});

describe('AlertZeroPublicPlugin trailAvailable$', () => {
  interface StartOptions {
    enabled?: boolean;
    setting$?: Observable<boolean>;
    license?: ReturnType<typeof licensingMock.createLicense>;
    spaces?: ReturnType<typeof createSpaces>;
    canRead?: boolean;
    buildFlavor?: 'traditional' | 'serverless';
  }

  const startPlugin = ({
    enabled = true,
    setting$ = new BehaviorSubject(true),
    license = licensingMock.createLicense({ license: { type: 'enterprise', status: 'active' } }),
    spaces = createSpaces('security'),
    canRead = true,
    buildFlavor = 'traditional',
  }: StartOptions = {}) => {
    const plugin = new AlertZeroPublicPlugin(createContext(createConfig({ enabled }), buildFlavor));
    const coreStart = withSetting(coreMock.createStart(), setting$);
    coreStart.application.capabilities = {
      ...coreStart.application.capabilities,
      alertzero: { show: canRead, write: canRead },
    };
    const contract = plugin.start(coreStart, {
      licensing: { ...createLicensing(), license$: new BehaviorSubject(license) },
      spaces,
    });
    const values: boolean[] = [];
    const subscription = contract.trailAvailable$.subscribe((value) => values.push(value));
    return { plugin, contract, values, subscription };
  };

  const lastValue = (values: boolean[]) => values[values.length - 1];

  it('is true when the setting is on, the space is supported, the subscription allows it and the user can read', async () => {
    const { values, subscription, plugin } = startPlugin();
    await flushPromises();

    expect(lastValue(values)).toBe(true);
    subscription.unsubscribe();
    plugin.stop();
  });

  it('is false until the availability inputs are known', async () => {
    const { values, subscription, plugin } = startPlugin();

    expect(values).toEqual([false]);
    await flushPromises();
    expect(values).toEqual([false, true]);
    subscription.unsubscribe();
    plugin.stop();
  });

  it('is false while the per-space setting is off', async () => {
    const { values, subscription, plugin } = startPlugin({ setting$: new BehaviorSubject(false) });
    await flushPromises();

    expect(lastValue(values)).toBe(false);
    subscription.unsubscribe();
    plugin.stop();
  });

  it.each([['oblt'], ['es']] as const)(
    'is false in a space with the %s solution view',
    async (solution) => {
      const { values, subscription, plugin } = startPlugin({ spaces: createSpaces(solution) });
      await flushPromises();

      expect(lastValue(values)).toBe(false);
      subscription.unsubscribe();
      plugin.stop();
    }
  );

  it('is false when the active space cannot be read', async () => {
    const spaces = createSpaces('security');
    spaces.getActiveSpace.mockRejectedValue(new Error('no space'));
    const { values, subscription, plugin } = startPlugin({ spaces });
    await flushPromises();

    expect(lastValue(values)).toBe(false);
    subscription.unsubscribe();
    plugin.stop();
  });

  it.each([
    ['a basic license', { type: 'basic', status: 'active' }],
    ['an expired enterprise license', { type: 'enterprise', status: 'expired' }],
  ] as const)('is false with %s', async (_name, license) => {
    const { values, subscription, plugin } = startPlugin({
      license: licensingMock.createLicense({ license }),
    });
    await flushPromises();

    expect(lastValue(values)).toBe(false);
    subscription.unsubscribe();
    plugin.stop();
  });

  it('is false in a serverless project until its tier allows AlertZero, then true', async () => {
    const { contract, values, subscription, plugin } = startPlugin({ buildFlavor: 'serverless' });
    await flushPromises();
    expect(lastValue(values)).toBe(false);

    contract.setServerlessTierAvailable(true);
    await flushPromises();
    expect(lastValue(values)).toBe(true);

    contract.setServerlessTierAvailable(false);
    await flushPromises();
    expect(lastValue(values)).toBe(false);
    subscription.unsubscribe();
    plugin.stop();
  });

  it("is false when the user's capabilities do not allow reading AlertZero", async () => {
    const { values, subscription, plugin } = startPlugin({ canRead: false });
    await flushPromises();

    expect(lastValue(values)).toBe(false);
    subscription.unsubscribe();
    plugin.stop();
  });

  it('follows the per-space setting while it changes, without repeating a value', async () => {
    const setting$ = new BehaviorSubject(true);
    const { values, subscription, plugin } = startPlugin({ setting$ });
    await flushPromises();

    setting$.next(false);
    setting$.next(false);
    setting$.next(true);
    await flushPromises();

    expect(values).toEqual([false, true, false, true]);
    subscription.unsubscribe();
    plugin.stop();
  });

  it('is false, and stays false, while AlertZero is disabled', async () => {
    const { values, subscription, plugin } = startPlugin({ enabled: false });
    await flushPromises();

    expect(values).toEqual([false]);
    subscription.unsubscribe();
    plugin.stop();
  });

  it('stops following its inputs once the plugin is stopped', async () => {
    const setting$ = new BehaviorSubject(true);
    const { values, subscription, plugin } = startPlugin({ setting$ });
    await flushPromises();
    plugin.stop();

    setting$.next(false);
    await flushPromises();

    expect(lastValue(values)).toBe(true);
    subscription.unsubscribe();
  });
});
