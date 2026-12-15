/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import useDeepCompareEffect from 'react-use/lib/useDeepCompareEffect';
import type { ChromeBreadcrumb } from '@kbn/core-chrome-browser';
import { i18n } from '@kbn/i18n';
import { useKibana } from './use_kibana';

export interface ContextEngineBreadcrumb {
  text: string;
  path?: string;
}

const contextTitle = i18n.translate('xpack.contextEngine.landing.breadcrumbs.title', {
  defaultMessage: 'Context',
});

/**
 * Sets breadcrumbs for the Context Engine app.
 *
 * Each page passes its own trail, from directly under the app root down to itself
 * (e.g. `[{ text: aiIndexId, path }, { text: kiTitle }]`);
 */
export const useContextEngineBreadcrumbs = (breadcrumbs: ContextEngineBreadcrumb[] = []) => {
  const {
    application,
    host: { appId, basePath, setBreadcrumbs },
  } = useKibana().services;

  // Perf improvement since breadcrumbs might change on every render
  useDeepCompareEffect(() => {
    const getHref = (path: string) =>
      application.getUrlForApp(appId, { path: `${basePath}${path}` });

    const tail: ChromeBreadcrumb[] = breadcrumbs.map(({ text, path }) => ({
      text,
      href: path !== undefined ? getHref(path) : undefined,
    }));

    // The host adds its own root crumb and clears the trail when the user leaves Context.
    setBreadcrumbs([
      { text: contextTitle, href: tail.length > 0 ? getHref('') : undefined },
      ...tail,
    ]);
  }, [breadcrumbs, application, appId, basePath, setBreadcrumbs]);
};
