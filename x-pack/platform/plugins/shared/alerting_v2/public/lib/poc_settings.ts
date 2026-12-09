/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** POC-only switches for the alert episode chart features, kept in localStorage. */
export type PocSettingKey = 'overlay' | 'annotationClick';

const STORAGE_PREFIX = 'alertingV2.poc.';

/** The overlay draws on every matching chart, so it starts off; the click action starts on. */
const DEFAULTS: Record<PocSettingKey, boolean> = { overlay: false, annotationClick: true };

export const isPocSettingEnabled = (key: PocSettingKey): boolean => {
  const stored = window.localStorage.getItem(`${STORAGE_PREFIX}${key}`);
  return stored === null ? DEFAULTS[key] : stored === 'true';
};

export const setPocSettingEnabled = (key: PocSettingKey, enabled: boolean): void => {
  window.localStorage.setItem(`${STORAGE_PREFIX}${key}`, String(enabled));
};
