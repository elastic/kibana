/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Active EA vision prototype version.
 *
 * Every version owns the whole Entity analytics area: the pages behind the secondary navigation
 * (`./versions.tsx`) and the pinned entities listed in it (`./pinned_entities_by_version.ts`).
 * To add a version: add its key and label here, then register its pages and pinned entities.
 * The prototype settings menu in the chrome header and the routes both read this module.
 */

import { useEffect, useState } from 'react';
import { BehaviorSubject, type Observable } from 'rxjs';

export type PrototypeVersion = 'v0' | 'v1';

/** The newest version. */
export const DEFAULT_PROTOTYPE_VERSION: PrototypeVersion = 'v1';

/** Newest first, as listed in the menu. */
export const PROTOTYPE_VERSION_OPTIONS: Array<{ key: PrototypeVersion; label: string }> = [
  { key: 'v1', label: 'v.1' },
  { key: 'v0', label: 'v.0' },
];

const STORAGE_KEY = 'securitySolution.entityAnalytics.prototypeVersion';
/**
 * Fired on `window` after the version changes, for code outside this plugin's bundle: the
 * navigation tree, which reads the stored version (see `entity_analytics_navigation_tree.ts`).
 */
const CHANGE_EVENT = 'securitySolution:entityAnalyticsPrototypeVersionChange';

const isVersion = (value: unknown): value is PrototypeVersion =>
  PROTOTYPE_VERSION_OPTIONS.some(({ key }) => key === value);

const read = (): PrototypeVersion => {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return isVersion(stored) ? stored : DEFAULT_PROTOTYPE_VERSION;
  } catch {
    return DEFAULT_PROTOTYPE_VERSION;
  }
};

const version$ = new BehaviorSubject<PrototypeVersion>(read());

export const activePrototypeVersion$: Observable<PrototypeVersion> = version$.asObservable();

export const getActivePrototypeVersion = (): PrototypeVersion => version$.getValue();

export const setActivePrototypeVersion = (version: PrototypeVersion): void => {
  if (version === version$.getValue()) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, version);
  } catch {
    // Storage full or disabled: the version still applies to this page load.
  }
  version$.next(version);
  window.dispatchEvent(new Event(CHANGE_EVENT));
};

export const useActivePrototypeVersion = (): [
  PrototypeVersion,
  (version: PrototypeVersion) => void
] => {
  const [version, setVersion] = useState(getActivePrototypeVersion);
  useEffect(() => {
    const subscription = version$.subscribe(setVersion);
    return () => subscription.unsubscribe();
  }, []);
  return [version, setActivePrototypeVersion];
};
