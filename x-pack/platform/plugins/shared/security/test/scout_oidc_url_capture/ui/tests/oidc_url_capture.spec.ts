/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  protocol,
  test,
  urlCaptureCases,
  urlCaptureHooks,
} from '../../../scout/ui/fixtures/url_capture_suite';

test.describe(
  `OpenID Connect URL capture (${protocol})`,
  { tag: ['@local-stateful-classic'] },
  () => {
    const hooks = urlCaptureHooks('oidc1');

    test.beforeAll(hooks.beforeAll);

    test.afterEach(hooks.afterEach);

    test.afterAll(hooks.afterAll);

    for (const { title, run } of urlCaptureCases) {
      test(title, run);
    }
  }
);
