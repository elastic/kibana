/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FC } from 'react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { EuiSkipLink, keys } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FLYOUT_SELECTOR, MAIN_CONTENT_SELECTORS } from '@kbn/ui-chrome-layout';
import type { ChromeBreadcrumb } from '@kbn/core-chrome-browser';
import { useObservable } from '@kbn/use-observable';
import { useChromeService } from '@kbn/core-chrome-browser-context';
import { useChromeComponentsDeps } from '../context';
import { useCustomBranding } from './chrome_hooks';
import { resolveChromeHeaderAnnouncement } from './resolve_chrome_header_announcement';

// Classic and project chrome both append this brand. Revisit in https://github.com/elastic/kibana/issues/289752
const DEFAULT_BRAND = 'Elastic';
const TITLE_SEPARATOR = ' - ';
// Only the latest page title is announced when several are waiting, e.g. after quick navigations
const PAGE_TITLE_ANNOUNCEMENT_KEY = 'pageTitle';

/**
 * The title the user was last told they are on. It outlives the announcer, which chrome unmounts
 * while it is hidden, e.g. in full screen mode: showing the chrome again mounts a new announcer for
 * a page the user never left, and a title it still remembers isn't announced a second time. A page
 * load has a single chrome, so module scope matches how long a page title stays current.
 */
let lastAnnouncedTitle = '';

/**
 * Forgets the last announced page title.
 * @internal Exported for tests, which mount announcers for unrelated pages in one document.
 */
export const resetLastAnnouncedPageTitle = () => {
  lastAnnouncedTitle = '';
};

const PageAnnouncerView: FC<{
  routeTitle: string;
  shouldHandleTab: boolean;
  onInteraction: () => void;
}> = ({ routeTitle, shouldHandleTab, onInteraction }) => {
  const { notifications } = useChromeComponentsDeps();
  const skipLinkRef = useRef<HTMLAnchorElement | null>(null);
  const onInteractionRef = useRef(onInteraction);
  onInteractionRef.current = onInteraction;

  // Announced through the shared screen reader queue, so a page change and a toast caused by the
  // same action are announced together instead of interrupting each other. Only a different title
  // is announced: apps that keep state in the URL hash change the location without a new page, and
  // chrome that was hidden and shown again, e.g. by full screen mode, comes back on the same page.
  useEffect(() => {
    if (routeTitle && routeTitle !== lastAnnouncedTitle) {
      lastAnnouncedTitle = routeTitle;
      notifications.screenReader.notify(routeTitle, { key: PAGE_TITLE_ANNOUNCEMENT_KEY });
    }
  }, [routeTitle, notifications]);

  useEffect(() => {
    const events: Array<keyof WindowEventMap> = ['keydown', 'mousedown'];

    const handleTabFn: EventListener = (e) => {
      if (shouldHandleTab && e instanceof KeyboardEvent && e.key === keys.TAB) {
        const activeElement = document.activeElement;
        const mainContent = document.querySelector(MAIN_CONTENT_SELECTORS.join(','));
        const openFlyout = document.querySelector(FLYOUT_SELECTOR);
        const isWithinMainContent = mainContent && mainContent.contains(activeElement);
        const isWithinFlyout = openFlyout && openFlyout.contains(activeElement);

        if (!isWithinMainContent && !isWithinFlyout) {
          skipLinkRef.current?.focus();
          e.preventDefault?.();
        }
      }
      onInteractionRef.current();
    };

    const removeListeners = () =>
      events.forEach((event) => window.removeEventListener(event, handleTabFn));

    if (shouldHandleTab) {
      events.forEach((event) => window.addEventListener(event, handleTabFn, { once: true }));
    } else {
      removeListeners();
    }
    return removeListeners;
  }, [shouldHandleTab]);

  return (
    <EuiSkipLink
      buttonRef={skipLinkRef}
      position="fixed"
      destinationId=""
      fallbackDestination={[FLYOUT_SELECTOR, ...MAIN_CONTENT_SELECTORS]}
      overrideLinkBehavior
      data-test-subj="skipToMainButton"
      role="button"
    >
      {i18n.translate('core.ui.skipToMainButton', {
        defaultMessage: 'Skip to main content',
      })}
    </EuiSkipLink>
  );
};

export const HeaderPageAnnouncer: FC<{
  breadcrumbs: ChromeBreadcrumb[];
}> = ({ breadcrumbs }) => {
  const [routeTitle, setRouteTitle] = useState('');
  const branding = useCustomBranding()?.pageTitle || DEFAULT_BRAND;
  const [shouldHandleTab, setShouldHandleTab] = useState(false);

  useEffect(() => {
    if (!breadcrumbs.length) {
      setRouteTitle('');
      return;
    }

    const breadcrumbText = [...breadcrumbs]
      .reverse()
      .map((breadcrumb) => {
        if (typeof breadcrumb['aria-label'] === 'string') {
          return breadcrumb['aria-label'];
        }

        if (typeof breadcrumb.text === 'string') {
          return breadcrumb.text;
        }

        return null;
      })
      .filter(Boolean) as string[];

    breadcrumbText.push(branding);

    const joinedBreadcrumbs = breadcrumbText.join(TITLE_SEPARATOR);

    if (routeTitle !== joinedBreadcrumbs) {
      setRouteTitle(joinedBreadcrumbs);
      setShouldHandleTab(true);
    }
  }, [breadcrumbs, branding, routeTitle]);

  return (
    <PageAnnouncerView
      routeTitle={routeTitle}
      shouldHandleTab={shouldHandleTab}
      onInteraction={() => setShouldHandleTab(false)}
    />
  );
};

export const ChromeHeaderPageAnnouncer: FC = () => {
  const chrome = useChromeService();
  const { application } = useChromeComponentsDeps();

  const inline$ = useMemo(() => chrome.inlineAppHeader.get$(), [chrome]);
  const registered$ = useMemo(() => chrome.appHeader.get$(), [chrome]);
  const navigation$ = useMemo(() => chrome.project.getNavigation$(), [chrome]);

  const inline = useObservable(inline$, undefined);
  const registered = useObservable(registered$, undefined);
  const navigation = useObservable(navigation$, undefined);
  const docTitleParts = useObservable(chrome.componentDeps.docTitleParts$, []);
  const location = useObservable(application.currentLocation$, '');
  const brand = useCustomBranding()?.pageTitle || DEFAULT_BRAND;

  const pageTitle = resolveChromeHeaderAnnouncement({
    inline,
    registeredTitle: registered?.title,
    docTitleParts,
    activeNodes: navigation?.activeNodes,
  });
  const announcement = pageTitle ? `${pageTitle}${TITLE_SEPARATOR}${brand}` : '';

  const [routeTitle, setRouteTitle] = useState('');
  const [shouldHandleTab, setShouldHandleTab] = useState(false);
  const previousLocationRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    const locationChanged = previousLocationRef.current !== location;
    previousLocationRef.current = location;

    if (locationChanged) {
      setShouldHandleTab(true);
    }

    // Deferred, so that a fallback title isn't announced right before the destination page sets its own
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => {
      timeout = setTimeout(() => setRouteTitle(announcement), 0);
    });

    return () => {
      cancelAnimationFrame(frame);
      if (timeout !== undefined) {
        clearTimeout(timeout);
      }
    };
  }, [announcement, location]);

  return (
    <PageAnnouncerView
      routeTitle={routeTitle}
      shouldHandleTab={shouldHandleTab}
      onInteraction={() => setShouldHandleTab(false)}
    />
  );
};
