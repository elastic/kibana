/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { firstValueFrom } from 'rxjs';
import { act } from 'react-dom/test-utils';
import type { MemoryHistory } from 'history';
import { createMemoryHistory } from 'history';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { analyticsServiceMock } from '@kbn/core-analytics-browser-mocks';
import { themeServiceMock } from '@kbn/core-theme-browser-mocks';
import { overlayServiceMock } from '@kbn/core-overlays-browser-mocks';
import { customBrandingServiceMock } from '@kbn/core-custom-branding-browser-mocks';
import type {
  AppMountParameters,
  AppSecondaryMountParameters,
  ScopedHistory,
} from '@kbn/core-application-browser';
import { ApplicationService } from '../src/application_service';
import type { InternalApplicationStart } from '../src/types';
import { createRenderer } from './utils';

describe('secondary app', () => {
  let history: MemoryHistory<unknown>;
  let start: InternalApplicationStart;
  let mounts: Record<string, number>;
  let unmounts: Record<string, number>;
  let secondaryMounts: number;
  let secondaryHistory: ScopedHistory | undefined;

  const browserUrl = () =>
    `${history.location.pathname}${history.location.search}${history.location.hash}`;

  beforeEach(async () => {
    history = createMemoryHistory({ initialEntries: ['/app/dashboards/view/1?_g=(t:1)'] });
    mounts = {};
    unmounts = {};
    secondaryMounts = 0;
    secondaryHistory = undefined;
    window.performance.mark = jest.fn();

    const http = httpServiceMock.createSetupContract({ basePath: '/test' });
    http.post.mockResolvedValue({ navLinks: {} });
    const service = new ApplicationService();
    const setup = service.setup({
      http,
      analytics: analyticsServiceMock.createAnalyticsServiceSetup(),
      history: history as any,
    });

    for (const id of ['dashboards', 'discover', 'agent_builder']) {
      setup.register(Symbol(), {
        id,
        title: id,
        mount: ({ element }: AppMountParameters) => {
          mounts[id] = (mounts[id] ?? 0) + 1;
          element.textContent = id;
          return () => {
            unmounts[id] = (unmounts[id] ?? 0) + 1;
          };
        },
        ...(id === 'agent_builder' && {
          secondary: {
            mount: ({ element, history: scopedHistory }: AppSecondaryMountParameters) => {
              secondaryMounts++;
              secondaryHistory = scopedHistory;
              element.textContent = 'secondary';
              return () => {};
            },
          },
        }),
      });
    }

    start = await service.start({
      http,
      overlays: overlayServiceMock.createStartContract(),
      theme: themeServiceMock.createStartContract(),
      customBranding: customBrandingServiceMock.createStartContract(),
      analytics: analyticsServiceMock.createAnalyticsServiceStart(),
    });
    await createRenderer(start.getComponent())();
    await act(async () => {
      start.secondary.open('agent_builder', { path: '/conversations/c1' });
    });
  });

  it('opens the secondary app without remounting the primary app', async () => {
    expect(browserUrl()).toBe('/app/dashboards/view/1/app/agent_builder/conversations/c1?_g=(t:1)');
    expect(mounts).toEqual({ dashboards: 1 });
    expect(await firstValueFrom(start.currentAppId$)).toBe('dashboards');
    expect(await firstValueFrom(start.secondary.currentSecondaryApp$)).toEqual({
      appId: 'agent_builder',
      path: '/conversations/c1',
    });
  });

  it('keeps the secondary app for navigateToApp and plain hrefs', async () => {
    await act(async () => {
      await start.navigateToApp('discover', { path: '/new' });
    });
    expect(browserUrl()).toBe('/app/discover/new/app/agent_builder/conversations/c1');

    await act(async () => {
      await start.navigateToUrl('/test/app/dashboards/view/2');
    });
    expect(browserUrl()).toBe('/app/dashboards/view/2/app/agent_builder/conversations/c1');
    expect(await firstValueFrom(start.currentAppId$)).toBe('dashboards');
  });

  it('navigates the secondary app for its own navigateToApp and getUrlForApp', async () => {
    expect(start.getUrlForApp('agent_builder', { path: '/conversations/c2' })).toBe(
      '/test/app/dashboards/view/1/app/agent_builder/conversations/c2?_g=(t:1)'
    );
    await act(async () => {
      await start.navigateToApp('agent_builder', { path: '/conversations/c2?x=1' });
    });
    expect(browserUrl()).toBe(
      '/app/dashboards/view/1/app/agent_builder/conversations/c2?_g=(t:1)&_s=x%3D1'
    );
    expect(mounts).toEqual({ dashboards: 1 });
  });

  it('returns URLs that keep the secondary app from getUrlForApp', () => {
    expect(start.getUrlForApp('discover', { path: '/new' })).toBe(
      '/test/app/discover/new/app/agent_builder/conversations/c1'
    );
  });

  it('navigates to URLs carrying the secondary app without a full reload', async () => {
    await act(async () => {
      await start.navigateToUrl('/test/app/discover/new/app/agent_builder/conversations/c3');
    });
    expect(browserUrl()).toBe('/app/discover/new/app/agent_builder/conversations/c3');
    expect(mounts.discover).toBe(1);
  });

  it('mounts the secondary app once, with a history scoped to its route', async () => {
    const update = createRenderer(start.getSecondaryComponent());
    await update();
    expect(secondaryMounts).toBe(1);
    expect(secondaryHistory?.location.pathname).toBe('/conversations/c1');

    await act(async () => {
      secondaryHistory?.push('/conversations/c4');
    });
    expect(browserUrl()).toBe('/app/dashboards/view/1/app/agent_builder/conversations/c4?_g=(t:1)');

    await act(async () => {
      await start.navigateToApp('discover');
    });
    await update();
    expect(secondaryMounts).toBe(1);
    expect(mounts).toEqual({ dashboards: 1, discover: 1 });
  });

  it('closes and promotes the secondary app', async () => {
    await act(async () => {
      start.secondary.close();
    });
    expect(browserUrl()).toBe('/app/dashboards/view/1?_g=(t:1)');
    expect(await firstValueFrom(start.secondary.currentSecondaryApp$)).toBeUndefined();
    expect(mounts).toEqual({ dashboards: 1 });

    await act(async () => {
      start.secondary.open('agent_builder', { path: '/conversations/c1' });
    });
    await act(async () => {
      start.secondary.promote();
    });
    expect(browserUrl()).toBe('/app/agent_builder/conversations/c1');
    expect(await firstValueFrom(start.currentAppId$)).toBe('agent_builder');
  });
});
