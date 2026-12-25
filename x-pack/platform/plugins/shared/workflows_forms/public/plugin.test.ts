/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { firstValueFrom, of, Subject } from 'rxjs';
import type { ContextProviderOpts, Event, IShipper } from '@elastic/ebt/client';
import { createAnalytics } from '@elastic/ebt/client';
import { coreMock } from '@kbn/core/public/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { WorkflowsFormsPlugin } from './plugin';

const getReferrerPolicy = () =>
  document.head.querySelector<HTMLMetaElement>('meta[name="referrer"]')?.content;

const getPageUrlProvider = (
  core: ReturnType<typeof coreMock.createSetup>
): ContextProviderOpts<{ page_url?: string }> =>
  core.analytics.registerContextProvider.mock.calls[0][0] as ContextProviderOpts<{
    page_url?: string;
  }>;

describe('WorkflowsFormsPlugin', () => {
  afterEach(() => {
    document.head.innerHTML = '';
    window.history.replaceState(null, '', '/');
  });

  it('sends no referrer from a form URL, which holds the form secret', () => {
    window.history.replaceState(null, '', '/forms/the-form-link-id');
    const core = coreMock.createSetup();

    new WorkflowsFormsPlugin().setup(core);

    expect(getReferrerPolicy()).toBe('no-referrer');
    expect(core.http.anonymousPaths.register).toHaveBeenCalled();
  });

  it('sends no referrer from a resume form URL, which holds the resume token', () => {
    window.history.replaceState(null, '', '/forms/resume/exec-1/step-1?token=secret');
    const core = coreMock.createSetup();

    new WorkflowsFormsPlugin().setup(core);

    expect(getReferrerPolicy()).toBe('no-referrer');
    expect(core.http.anonymousPaths.register).toHaveBeenCalledWith('/forms/resume/exec-1/step-1');
  });

  it('keeps the referrer policy of other Kibana forms', () => {
    window.history.replaceState(null, '', '/app/home');
    const core = coreMock.createSetup();

    new WorkflowsFormsPlugin().setup(core);

    expect(getReferrerPolicy()).toBeUndefined();
  });

  describe('telemetry page url', () => {
    it('reports a stable page url for a form, without the form link ID', async () => {
      window.history.replaceState(null, '', '/forms/the-form-link-id');
      const core = coreMock.createSetup();

      new WorkflowsFormsPlugin().setup(core);

      await expect(firstValueFrom(getPageUrlProvider(core).context$)).resolves.toEqual({
        page_url: '/forms/[formLinkId]',
      });
    });

    it('reports a stable page url for a resume form, without the execution ID and the step ID', async () => {
      window.history.replaceState(null, '', '/forms/resume/exec-1/step-1');
      const core = coreMock.createSetup();

      new WorkflowsFormsPlugin().setup(core);

      await expect(firstValueFrom(getPageUrlProvider(core).context$)).resolves.toEqual({
        page_url: '/forms/resume/[executionId]/[stepId]',
      });
    });

    it('reports no page url outside the forms app, so the core value stays', async () => {
      window.history.replaceState(null, '', '/app/home');
      const core = coreMock.createSetup();

      new WorkflowsFormsPlugin().setup(core);

      await expect(firstValueFrom(getPageUrlProvider(core).context$)).resolves.toEqual({
        page_url: undefined,
      });
    });

    it('follows the location after the page load', async () => {
      window.history.replaceState(null, '', '/app/home');
      const core = coreMock.createSetup();
      const coreStart = coreMock.createStart();
      const currentLocation$ = new Subject<string>();
      coreStart.application.currentLocation$ = currentLocation$;
      const plugin = new WorkflowsFormsPlugin();
      plugin.setup(core);
      plugin.start(coreStart);

      currentLocation$.next('/forms/the-form-link-id');
      await expect(firstValueFrom(getPageUrlProvider(core).context$)).resolves.toEqual({
        page_url: '/forms/[formLinkId]',
      });

      currentLocation$.next('/app/home');
      await expect(firstValueFrom(getPageUrlProvider(core).context$)).resolves.toEqual({
        page_url: undefined,
      });
    });

    // The analytics client merges context providers in registration order. This test fails if a
    // new client version changes the order, and the core page url wins again.
    it('replaces the page url that core registers first', async () => {
      const reportEvents = jest.fn<void, [Event[]]>();
      class TestShipper implements IShipper {
        public static shipperName = 'test';
        public reportEvents = reportEvents;
        public optIn = jest.fn();
        public flush = jest.fn();
        public shutdown = jest.fn();
      }
      const analytics = createAnalytics({
        isDev: true,
        logger: loggerMock.create(),
      });
      analytics.registerShipper(TestShipper, {});
      analytics.registerEventType({ eventType: 'test', schema: {} });
      analytics.optIn({ global: { enabled: true } });
      analytics.registerContextProvider({
        name: 'page url',
        context$: of({ page_url: '/forms/the-form-link-id' }),
        schema: { page_url: { type: 'text', _meta: { description: 'The page url' } } },
      });

      window.history.replaceState(null, '', '/forms/the-form-link-id');
      const core = coreMock.createSetup();
      new WorkflowsFormsPlugin().setup(core);
      analytics.registerContextProvider(getPageUrlProvider(core));
      analytics.reportEvent('test', {});
      await analytics.flush();

      expect(reportEvents).toHaveBeenCalledWith([
        expect.objectContaining({ context: { page_url: '/forms/[formLinkId]' } }),
      ]);
      await analytics.shutdown();
    });
  });

  describe('execution context url', () => {
    it('sets a stable url for a form, without the form link ID', () => {
      window.history.replaceState(null, '', '/forms/the-form-link-id');
      const core = coreMock.createSetup();

      new WorkflowsFormsPlugin().setup(core);

      expect(core.executionContext.set).toHaveBeenCalledWith({ url: '/forms/[formLinkId]' });
    });

    it('keeps the url outside the forms app', () => {
      window.history.replaceState(null, '', '/app/home');
      const core = coreMock.createSetup();

      new WorkflowsFormsPlugin().setup(core);

      expect(core.executionContext.set).not.toHaveBeenCalled();
    });
  });
});
