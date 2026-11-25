/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { lazy, Suspense } from 'react';
import type { ChromeStart } from '@kbn/core/public';

const LazyPrototypeSettingsControl = lazy(async () => {
  const { PrototypeSettingsControl } = await import('./prototype_settings_control');
  return { default: PrototypeSettingsControl };
});

/**
 * Chrome has no generic slot for header buttons; the AI button slot renders any registration
 * as-is, next to the AI Agent button.
 */
export const registerPrototypeSettingsControl = (chrome: ChromeStart): void => {
  chrome.controls.aiButton.register({
    content: (
      <Suspense fallback={null}>
        <LazyPrototypeSettingsControl />
      </Suspense>
    ),
  });
};
