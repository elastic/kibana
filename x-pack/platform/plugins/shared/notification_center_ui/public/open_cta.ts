/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApplicationStart } from '@kbn/core/public';
import type { SharePluginStart } from '@kbn/share-plugin/public';
import type { SerializableRecord } from '@kbn/utility-types';
import type { Cta } from '@kbn/notification-center-plugin/common';

type Locators = SharePluginStart['url']['locators'];

const locatorParams = (cta: Cta): SerializableRecord => ({ ...(cta.locator?.params ?? {}) });

/** URL for the row. Locator URLs win. The stored path is the fallback. */
export const getCtaHref = async (
  cta: Cta | undefined,
  locators: Locators,
  prepend: (path: string) => string
): Promise<string | undefined> => {
  if (!cta) {
    return undefined;
  }
  if (cta.locator) {
    const locator = locators.get(cta.locator.id);
    if (locator) {
      try {
        return await locator.getUrl(locatorParams(cta));
      } catch {
        // The stored path still gives a destination when the locator cannot build a URL.
      }
    }
  }
  return cta.link ? prepend(cta.link) : undefined;
};

/**
 * Follow a call-to-action. A locator is resolved through the share service.
 * Returns false when nothing navigable is registered.
 */
export const navigateToCta = async (
  cta: Cta | undefined,
  locators: Locators,
  application: ApplicationStart,
  prepend: (path: string) => string
): Promise<boolean> => {
  if (!cta) {
    return false;
  }
  if (cta.locator) {
    const locator = locators.get(cta.locator.id);
    if (locator) {
      await locator.navigate(locatorParams(cta));
      return true;
    }
  }
  if (cta.link) {
    await application.navigateToUrl(prepend(cta.link));
    return true;
  }
  return false;
};
