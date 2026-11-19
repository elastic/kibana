/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createBrowserHistory, createMemoryHistory, type Location } from 'history';
import { SecondaryAppController } from './secondary_app_controller';

const secondary = { mount: () => () => {} };

const url = ({ pathname, search, hash }: Pick<Location, 'pathname' | 'search' | 'hash'>) =>
  `${pathname}${search}${hash}`;

const REGISTERED_APP_IDS = ['agent_builder', 'dashboards', 'discover'];

const setup = (
  initialPath = '/app/dashboards#/view/1?_g=(t:1)',
  availableAppIds = REGISTERED_APP_IDS
) => {
  const browserHistory = createMemoryHistory<unknown>({ initialEntries: [initialPath] });
  const controller = new SecondaryAppController();
  const history = controller.attach(browserHistory);
  controller.register('agent_builder', secondary);
  controller.setAvailableAppIds(availableAppIds, REGISTERED_APP_IDS);
  return {
    browserHistory,
    controller,
    history,
    browserUrl: () => url(browserHistory.location),
    primaryUrl: () => url(history.location),
  };
};

describe('SecondaryAppController', () => {
  beforeEach(() => window.sessionStorage.clear());

  it('rejects apps outside the allowlist', () => {
    expect(() => new SecondaryAppController().register('dashboards', secondary)).toThrow(
      /can't open in the secondary slot/
    );
  });

  it("opens and closes the secondary app, keeping the primary app's URL", () => {
    const { controller, browserUrl, primaryUrl } = setup();
    controller.open('agent_builder', { path: '/conversations/c1?foo=bar' });

    expect(browserUrl()).toBe(
      '/app/dashboards/app/agent_builder/conversations/c1?_s=foo%3Dbar#/view/1?_g=(t:1)'
    );
    expect(primaryUrl()).toBe('/app/dashboards#/view/1?_g=(t:1)');
    expect(controller.currentSecondaryAppId).toBe('agent_builder');

    controller.close();
    expect(browserUrl()).toBe('/app/dashboards#/view/1?_g=(t:1)');
    expect(controller.isActive).toBe(false);
  });

  it('keeps the secondary app when the primary app navigates', () => {
    const { controller, history, browserUrl } = setup();
    controller.open('agent_builder', { path: '/conversations/c1' });
    history.push('/app/discover#/view/2?_a=(q:1)');
    expect(browserUrl()).toBe('/app/discover/app/agent_builder/conversations/c1#/view/2?_a=(q:1)');
  });

  it("navigates the secondary app's history without notifying the primary app", () => {
    const { controller, history, browserUrl } = setup();
    controller.open('agent_builder');
    const primaryLocations: string[] = [];
    history.listen((location) => primaryLocations.push(url(location)));

    const secondaryHistory = controller.createSecondaryHistory();
    const secondaryLocations: string[] = [];
    secondaryHistory.listen((location) => secondaryLocations.push(url(location)));
    secondaryHistory.push('/app/agent_builder/conversations/c2?x=1');

    expect(browserUrl()).toBe(
      '/app/dashboards/app/agent_builder/conversations/c2?_s=x%3D1#/view/1?_g=(t:1)'
    );
    expect(secondaryLocations).toEqual(['/app/agent_builder/conversations/c2?x=1']);
    expect(new Set(primaryLocations)).toEqual(new Set(['/app/dashboards#/view/1?_g=(t:1)']));
  });

  it('promotes the secondary app to the primary slot', () => {
    const { controller, browserUrl } = setup();
    controller.open('agent_builder', { path: '/conversations/c1?foo=bar' });
    controller.promote();
    expect(browserUrl()).toBe('/app/agent_builder/conversations/c1?foo=bar');
    expect(controller.isActive).toBe(false);
  });

  it('collapses the same app in both slots to the primary', () => {
    const { controller, browserUrl } = setup(
      '/app/agent_builder/agents/app/agent_builder/conversations/c1'
    );
    expect(browserUrl()).toBe('/app/agent_builder/agents');
    expect(controller.isActive).toBe(false);
  });

  describe('stripping a secondary app that cannot open', () => {
    it('strips an app without a secondary mount, with its query', () => {
      const { controller, browserUrl, primaryUrl } = setup(
        '/app/dashboards/app/discover/view?_g=(t:1)&_s=x%3D1#/view/1'
      );
      expect(browserUrl()).toBe('/app/dashboards?_g=(t:1)#/view/1');
      expect(primaryUrl()).toBe('/app/dashboards?_g=(t:1)#/view/1');
      expect(controller.isActive).toBe(false);
    });

    it('strips a secondary app the user cannot access', () => {
      const { controller, browserUrl } = setup('/app/dashboards/app/agent_builder/c1', [
        'dashboards',
        'discover',
      ]);
      expect(browserUrl()).toBe('/app/dashboards');
      expect(controller.isActive).toBe(false);
    });

    it('strips one written by the primary app', () => {
      const { history, browserUrl } = setup();
      history.push('/app/dashboards/list/app/discover');
      expect(browserUrl()).toBe('/app/dashboards/list');
    });

    it('leaves a path segment that is not an app', () => {
      const { browserUrl } = setup('/app/dashboards/app/not-an-app/1');
      expect(browserUrl()).toBe('/app/dashboards/app/not-an-app/1');
    });
  });

  it('formats app paths for the slot that owns them', () => {
    const { controller } = setup('/app/dashboards/view/1?_g=(t:1)');
    controller.open('agent_builder', { path: '/conversations/c1' });
    expect(controller.formatAppPath('/app/discover#/new')).toBe(
      '/app/discover/app/agent_builder/conversations/c1#/new'
    );
    expect(controller.formatAppPath('/app/agent_builder/conversations/c2')).toBe(
      '/app/dashboards/view/1/app/agent_builder/conversations/c2?_g=(t:1)'
    );
  });

  describe('protecting the secondary query', () => {
    const withQuery = '/app/dashboards/app/agent_builder/c1?_s=foo%3Dbar';
    const withoutQuery = '/app/dashboards/app/agent_builder/c1';

    it("restores `_s` on load into an entry core didn't write", () => {
      setup(withQuery);
      const { browserUrl } = setup(withoutQuery);
      expect(browserUrl()).toBe(withQuery);
    });

    it('trusts entries core wrote, including ones without a query', () => {
      const { controller, browserHistory, browserUrl } = setup(withQuery);
      const secondaryHistory = controller.createSecondaryHistory();
      secondaryHistory.push('/app/agent_builder/c1');
      expect(browserUrl()).toBe(withoutQuery);
      secondaryHistory.push('/app/agent_builder/c1?foo=baz');
      browserHistory.goBack();
      expect(browserUrl()).toBe(withoutQuery);
    });

    it('leaves a different secondary path, or a closed secondary app, as it is', () => {
      setup(withQuery);
      expect(setup('/app/dashboards/app/agent_builder/c2').browserUrl()).toBe(
        '/app/dashboards/app/agent_builder/c2'
      );
      expect(setup('/app/dashboards').browserUrl()).toBe('/app/dashboards');
    });

    describe('untracked writes', () => {
      let navigation: EventTarget;
      const flush = () => new Promise((resolve) => setTimeout(resolve));
      const windowUrl = () => url(window.location);

      beforeEach(() => {
        navigation = new EventTarget();
        Object.assign(window, { navigation });
      });
      afterAll(() => Reflect.deleteProperty(window, 'navigation'));

      const setupBrowser = () => {
        window.history.replaceState(null, '', '/app/dashboards');
        const controller = new SecondaryAppController();
        const browserHistory = createBrowserHistory();
        controller.attach(browserHistory);
        controller.register('agent_builder', secondary);
        controller.setAvailableAppIds(['agent_builder', 'dashboards'], REGISTERED_APP_IDS);
        controller.open('agent_builder', { path: '/c1?foo=bar' });
        return controller;
      };

      const rawWrite = async (target: string) => {
        window.history.replaceState(null, '', target);
        navigation.dispatchEvent(new Event('currententrychange'));
        await flush();
      };

      it('restores the query a raw write dropped', async () => {
        setupBrowser();
        await rawWrite('/app/dashboards/app/agent_builder/c1?x=1');
        expect(windowUrl()).toBe('/app/dashboards/app/agent_builder/c1?x=1&_s=foo%3Dbar');
      });

      it('restores the segment of the open secondary app', async () => {
        setupBrowser();
        await rawWrite('/app/dashboards/list');
        expect(windowUrl()).toBe('/app/dashboards/list/app/agent_builder/c1?_s=foo%3Dbar');
      });

      it("ignores core's own writes", async () => {
        const controller = setupBrowser();
        controller.close();
        navigation.dispatchEvent(new Event('currententrychange'));
        await flush();
        expect(windowUrl()).toBe('/app/dashboards');
      });
    });
  });

  it('keeps the width within the window, and persists it', () => {
    window.localStorage.clear();
    const { controller } = setup();
    expect(controller.getWidth()).toBe(Math.max(320, Math.floor(window.innerWidth * 0.3)));
    controller.setWidth(10);
    expect(controller.getWidth()).toBe(320);
    controller.setWidth(window.innerWidth);
    expect(controller.getWidth()).toBe(Math.max(320, window.innerWidth - 320));
    expect(new SecondaryAppController().getWidth()).toBe(controller.getWidth());
  });

  it("keeps each history's hrefs in its own URL space", () => {
    const { controller, history } = setup();
    controller.open('agent_builder', { path: '/conversations/c1' });
    expect(history.createHref({ pathname: '/app/discover' })).toBe('/app/discover');
    expect(
      controller.createSecondaryHistory().createHref({ pathname: '/app/agent_builder/c2' })
    ).toBe('/app/agent_builder/c2');
  });
});
