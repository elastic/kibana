/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Feature } from './constants';

/** A whole feature, or only some of its apps. */
export type FeatureSelector = string | { feature: string; apps: string[] };

const matchesSelector = (selector: FeatureSelector, featureId: string, appId: string): boolean =>
  typeof selector === 'string'
    ? featureId === selector
    : selector.feature === featureId && selector.apps.includes(appId);

/**
 * Builds the `navLinks` map the capabilities API is expected to return, from the live list of
 * features. `management` and `kibana` aren't first-class features, but treating them as such keeps
 * the expectations uniform.
 */
export const createNavLinksBuilder = (features: Feature[]) => {
  const allFeatures: Record<string, { app: string[] }> = {
    ...Object.fromEntries(features.map(({ id, app }) => [id, { app }])),
    management: { app: ['kibana:stack_management'] },
    kibana: { app: ['kibana'] },
  };

  const build = (isEnabled: (featureId: string, appId: string) => boolean) =>
    Object.fromEntries(
      Object.entries(allFeatures).flatMap(([featureId, { app }]) =>
        app.map((appId) => [appId, isEnabled(featureId, appId)])
      )
    ) as Record<string, boolean>;

  return {
    all: () => build(() => true),
    except: (...selectors: FeatureSelector[]) =>
      build(
        (featureId, appId) =>
          !selectors.some((selector) => matchesSelector(selector, featureId, appId))
      ),
    only: (...selectors: FeatureSelector[]) =>
      build((featureId, appId) =>
        selectors.some((selector) => matchesSelector(selector, featureId, appId))
      ),
    /** Enables exactly the given apps, whichever feature they belong to. */
    onlyApps: (appIds: Iterable<string>) => {
      const enabledApps = new Set(appIds);
      return build((_featureId, appId) => enabledApps.has(appId));
    },
  };
};

export type NavLinksBuilder = ReturnType<typeof createNavLinksBuilder>;
