/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import useObservable from 'react-use/lib/useObservable';
import { BehaviorSubject } from 'rxjs';

import { EuiLoadingSpinner } from '@elastic/eui';
import type { AnalyticsServiceStart } from '@kbn/core-analytics-browser';
import type { InternalApplicationStart } from '@kbn/core-application-browser-internal';
import type { InternalChromeStart } from '@kbn/core-chrome-browser-internal';
import type { ExecutionContextStart } from '@kbn/core-execution-context-browser';
import type { I18nStart } from '@kbn/core-i18n-browser';
import type { OverlayStart } from '@kbn/core-overlays-browser';
import type { ThemeServiceStart } from '@kbn/core-theme-browser';
import type { UserProfileService } from '@kbn/core-user-profile-browser';
import type { CoreAuthenticationService } from '@kbn/core-security-browser';
import { KibanaRenderContextProvider } from '@kbn/react-kibana-context-render';
import { KibanaRootContextProvider } from '@kbn/react-kibana-context-root';
import type { InternalHttpStart } from '@kbn/core-http-browser-internal';
import type { DocLinksStart } from '@kbn/core-doc-links-browser';
import type { CustomBrandingStart } from '@kbn/core-custom-branding-browser';
import type { NotificationsStart } from '@kbn/core-notifications-browser';
import type { RenderingService as IRenderingService } from '@kbn/core-rendering-browser';
import { APP_SECONDARY_SCROLL_CONTAINER_ID, type LayoutService } from '@kbn/core-chrome-layout';
import { GridLayout } from '@kbn/core-chrome-layout/layouts/grid';
import { GlobalRedirectAppLink } from '@kbn/global-redirect-app-links';
import type { CoreEnv } from '@kbn/core-base-browser-internal';
import ReactDOM from 'react-dom';
import { createRoot } from 'react-dom/client';

export interface RenderingServiceContextDeps {
  analytics: AnalyticsServiceStart;
  executionContext: ExecutionContextStart;
  i18n: I18nStart;
  theme: ThemeServiceStart;
  userProfile: UserProfileService;
  authc: CoreAuthenticationService;
  chrome: InternalChromeStart;
  coreEnv: CoreEnv;
}

export interface RenderingServiceRenderCoreDeps {
  application: InternalApplicationStart;
  chrome: InternalChromeStart;
  overlays: OverlayStart;
  http: InternalHttpStart;
  docLinks: DocLinksStart;
  customBranding: CustomBrandingStart;
  notifications: NotificationsStart;
}

export interface RenderingServiceInternalStart extends IRenderingService {
  renderCore: (
    renderCoreDeps: RenderingServiceRenderCoreDeps,
    targetDomElement: HTMLDivElement
  ) => void;
  createWithChrome: (chrome: InternalChromeStart) => IRenderingService;
}

/**
 * Renders all Core UI in a single React tree.
 *
 * @internalRemarks Currently this only renders Chrome UI. Notifications and
 * Overlays UI should be moved here as well (https://github.com/elastic/kibana/issues/247820).
 *
 * @internal
 */
export class RenderingService implements IRenderingService {
  private contextDeps = new BehaviorSubject<RenderingServiceContextDeps | null>(null);

  /**
   * @internal
   */
  public start(deps: RenderingServiceContextDeps): RenderingServiceInternalStart {
    this.contextDeps.next(deps);

    const contract = {
      renderCore: this.renderCore.bind(this),
      addContext: this.addContext.bind(this),
      createWithChrome: this.createWithChrome.bind(this),
    };
    return contract;
  }

  /**
   * @internal
   */
  public renderCore(
    renderCoreDeps: RenderingServiceRenderCoreDeps,
    targetDomElement: HTMLDivElement
  ) {
    const startServices = this.contextDeps.getValue()!;

    const layout: LayoutService = new GridLayout(renderCoreDeps);

    const Layout = layout.getComponent();

    const element = (
      <KibanaRootContextProvider {...startServices} globalStyles={true}>
        <GlobalRedirectAppLink navigateToUrl={renderCoreDeps.application.navigateToUrl} />
        <Layout />
      </KibanaRootContextProvider>
    );

    if (startServices.coreEnv.isCoreRenderingInReactConcurrentMode) {
      createRoot(targetDomElement).render(element);
    } else {
      ReactDOM.render(element, targetDomElement);
    }
  }

  private createContextWrapper(chromeOverride?: InternalChromeStart, flyoutContainer?: string) {
    const deps$ = this.contextDeps;
    return React.memo<{ children: React.ReactNode }>(({ children }) => {
      /**
       * The dependencies are captured using BehaviorSubject, because we assume that Kibana plugins' start
       * methods could be called before the CoreStart services are completely settled internally. If this
       * assumption is wrong, the available dependencies are given as the initial value to `useObservable`, and
       * there is no unnecessary re-render.
       */
      const deps = useObservable(deps$, deps$.getValue());

      if (!deps) {
        return <EuiLoadingSpinner size="s" />;
      }

      return (
        <KibanaRenderContextProvider
          analytics={deps.analytics}
          executionContext={deps.executionContext}
          i18n={deps.i18n}
          theme={deps.theme}
          userProfile={deps.userProfile}
          authc={deps.authc}
          coreEnv={deps.coreEnv}
          chrome={chromeOverride ?? deps.chrome}
          flyoutContainer={flyoutContainer}
        >
          {children}
        </KibanaRenderContextProvider>
      );
    });
  }

  // Memoized context wrapper component to prevent recreation on each addContext call
  private readonly ContextWrapper = this.createContextWrapper();

  /**
   * @public
   */
  public addContext(element: React.ReactNode): React.ReactElement<string> {
    const { ContextWrapper } = this;
    return <ContextWrapper>{element}</ContextWrapper>;
  }

  /**
   * Returns a RenderingService whose `addContext` binds the provided Chrome instance
   * and scopes EUI flyouts to the secondary panel container.
   * @internal
   */
  public createWithChrome(chrome: InternalChromeStart): IRenderingService {
    const PanelContextWrapper = this.createContextWrapper(
      chrome,
      `#${APP_SECONDARY_SCROLL_CONTAINER_ID}`
    );
    return {
      addContext: (element: React.ReactNode) => (
        <PanelContextWrapper>{element}</PanelContextWrapper>
      ),
    };
  }
}
