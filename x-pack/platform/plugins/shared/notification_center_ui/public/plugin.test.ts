/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import type { SecurityPluginSetup } from '@kbn/security-plugin-types-public';
import { sharePluginMock } from '@kbn/share-plugin/public/mocks';
import { BehaviorSubject } from 'rxjs';
import { NotificationCenterChrome } from './notification_center_chrome';
import { NotificationSettings } from './notification_settings';
import { NotificationCenterUiPlugin } from './plugin';

const grantShowPrivilege = (coreStart: ReturnType<typeof coreMock.createStart>) => {
  Object.assign(coreStart.application.capabilities, {
    notificationCenter: { show: true },
  });
};

const chromeStyle$ = (style: 'classic' | 'project') =>
  new BehaviorSubject<'classic' | 'project'>(style);

const solution$ = (id: 'es' | 'security' | null) =>
  new BehaviorSubject<'es' | 'security' | null>(id);

const startPlugin = (
  coreStart: ReturnType<typeof coreMock.createStart>,
  {
    enabled = new BehaviorSubject(false),
    segment = new BehaviorSubject('search'),
    chromeStyle = chromeStyle$('classic'),
    solution = solution$(null),
    settingEnabled = new BehaviorSubject(true),
  }: {
    enabled?: BehaviorSubject<boolean>;
    segment?: BehaviorSubject<string>;
    chromeStyle?: BehaviorSubject<'classic' | 'project'>;
    solution?: BehaviorSubject<'es' | 'security' | null>;
    settingEnabled?: BehaviorSubject<boolean>;
  } = {}
) => {
  (coreStart.featureFlags.getBooleanValue$ as jest.Mock).mockReturnValue(enabled);
  (coreStart.featureFlags.getStringValue$ as jest.Mock).mockReturnValue(segment);
  (coreStart.chrome.getChromeStyle$ as jest.Mock).mockReturnValue(chromeStyle);
  (coreStart.chrome.getActiveSolutionNavId$ as jest.Mock).mockReturnValue(solution);
  (coreStart.settings.client.get$ as jest.Mock).mockReturnValue(settingEnabled);
  const plugin = new NotificationCenterUiPlugin();
  plugin.start(coreStart, { share: sharePluginMock.createStartContract() });
  return plugin;
};

describe('NotificationCenterUiPlugin', () => {
  it('registers notification settings on the account page', () => {
    const registerSection = jest.fn();
    const plugin = new NotificationCenterUiPlugin();

    plugin.setup(coreMock.createSetup(), {
      share: sharePluginMock.createSetupContract(),
      security: {
        accountManagement: { registerSection },
      } as unknown as SecurityPluginSetup,
    });

    expect(registerSection).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'notification-settings', order: 100 })
    );
    expect(registerSection.mock.calls[0][0].render().type).toBe(NotificationSettings);
  });

  it('skips account settings when the security plugin is absent', () => {
    const plugin = new NotificationCenterUiPlugin();

    expect(() =>
      plugin.setup(coreMock.createSetup(), {
        share: sharePluginMock.createSetupContract(),
      })
    ).not.toThrow();
  });

  it('leaves the header empty when the UI flag is off', () => {
    const coreStart = coreMock.createStart();
    grantShowPrivilege(coreStart);
    const plugin = startPlugin(coreStart, {
      enabled: new BehaviorSubject(false),
      chromeStyle: chromeStyle$('project'),
      solution: solution$('es'),
    });

    expect(coreStart.chrome.controls.notifications.set).not.toHaveBeenCalled();
    plugin.stop();
  });

  it('leaves the header empty when the advanced setting is off', () => {
    const coreStart = coreMock.createStart();
    grantShowPrivilege(coreStart);
    const plugin = startPlugin(coreStart, {
      enabled: new BehaviorSubject(true),
      chromeStyle: chromeStyle$('project'),
      solution: solution$('es'),
      settingEnabled: new BehaviorSubject(false),
    });

    expect(coreStart.chrome.controls.notifications.set).not.toHaveBeenCalled();
    plugin.stop();
  });

  it('leaves the header empty on classic navigation', () => {
    const coreStart = coreMock.createStart();
    grantShowPrivilege(coreStart);
    const plugin = startPlugin(coreStart, {
      enabled: new BehaviorSubject(true),
      chromeStyle: chromeStyle$('classic'),
      solution: solution$('es'),
    });

    expect(coreStart.chrome.controls.notifications.set).not.toHaveBeenCalled();
    plugin.stop();
  });

  it('leaves the header empty when the active solution does not match the segment', () => {
    const coreStart = coreMock.createStart();
    grantShowPrivilege(coreStart);
    const plugin = startPlugin(coreStart, {
      enabled: new BehaviorSubject(true),
      segment: new BehaviorSubject('search'),
      chromeStyle: chromeStyle$('project'),
      solution: solution$('security'),
    });

    expect(coreStart.chrome.controls.notifications.set).not.toHaveBeenCalled();
    plugin.stop();
  });

  it('leaves the header empty without the show privilege', () => {
    const coreStart = coreMock.createStart();
    const plugin = startPlugin(coreStart, {
      enabled: new BehaviorSubject(true),
      chromeStyle: chromeStyle$('project'),
      solution: solution$('es'),
    });

    expect(coreStart.chrome.controls.notifications.set).not.toHaveBeenCalled();
    plugin.stop();
  });

  it('mounts the bell for the Search project nav and removes it when a gate drops', () => {
    const coreStart = coreMock.createStart();
    grantShowPrivilege(coreStart);
    const enabled = new BehaviorSubject(true);
    const chromeStyle = new BehaviorSubject<'classic' | 'project'>('project');
    const plugin = startPlugin(coreStart, {
      enabled,
      chromeStyle,
      solution: solution$('es'),
    });
    const set = coreStart.chrome.controls.notifications.set as jest.Mock;

    expect(set).toHaveBeenCalledTimes(1);
    expect(set.mock.calls[0][0].type).toBe(NotificationCenterChrome);

    chromeStyle.next('classic');
    expect(set).toHaveBeenLastCalledWith(undefined);

    chromeStyle.next('project');
    expect(set.mock.calls.at(-1)?.[0].type).toBe(NotificationCenterChrome);

    enabled.next(false);
    expect(set).toHaveBeenLastCalledWith(undefined);

    plugin.stop();
    enabled.next(true);
    expect(set).toHaveBeenLastCalledWith(undefined);
  });
});
