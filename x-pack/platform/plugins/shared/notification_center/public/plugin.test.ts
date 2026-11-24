/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import { BehaviorSubject } from 'rxjs';
import { NotificationCenterPlugin } from './plugin';
import { NotificationCenterBell } from './components/notification_center_bell';

const grantShowPrivilege = (coreStart: ReturnType<typeof coreMock.createStart>) => {
  Object.assign(coreStart.application.capabilities, {
    notificationCenter: { show: true },
  });
};

describe('NotificationCenterPlugin', () => {
  it('leaves the header empty when the UI flag is off', () => {
    const plugin = new NotificationCenterPlugin();
    const coreStart = coreMock.createStart();
    grantShowPrivilege(coreStart);

    plugin.start(coreStart);

    expect(coreStart.chrome.controls.notifications.set).not.toHaveBeenCalled();
    plugin.stop();
  });

  it('leaves the header empty without the show privilege', () => {
    const plugin = new NotificationCenterPlugin();
    const coreStart = coreMock.createStart();
    (coreStart.featureFlags.getBooleanValue$ as jest.Mock).mockReturnValue(
      new BehaviorSubject(true)
    );

    plugin.start(coreStart);

    expect(coreStart.chrome.controls.notifications.set).not.toHaveBeenCalled();
    plugin.stop();
  });

  it('mounts the bell when the flag and privilege are on, and removes it when either drops', () => {
    const plugin = new NotificationCenterPlugin();
    const coreStart = coreMock.createStart();
    grantShowPrivilege(coreStart);
    const enabled$ = new BehaviorSubject(true);
    (coreStart.featureFlags.getBooleanValue$ as jest.Mock).mockReturnValue(enabled$);
    const set = coreStart.chrome.controls.notifications.set as jest.Mock;

    plugin.start(coreStart);

    expect(set).toHaveBeenCalledTimes(1);
    expect(set.mock.calls[0][0].type).toBe(NotificationCenterBell);

    enabled$.next(true);
    expect(set).toHaveBeenCalledTimes(1);

    enabled$.next(false);
    expect(set).toHaveBeenLastCalledWith(undefined);

    enabled$.next(true);
    expect(set.mock.calls.at(-1)?.[0].type).toBe(NotificationCenterBell);

    plugin.stop();
    expect(set).toHaveBeenLastCalledWith(undefined);

    enabled$.next(false);
    enabled$.next(true);
    expect(set).toHaveBeenLastCalledWith(undefined);
  });
});
