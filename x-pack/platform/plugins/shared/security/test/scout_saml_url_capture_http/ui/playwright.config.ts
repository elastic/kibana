/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPlaywrightConfig } from '@kbn/scout';

// Runs the `scout_saml_url_capture` specs over plain HTTP; Scout picks the `saml_url_capture_http` servers
// from this folder name. The variable puts the transport in the titles, which Scout uses for test IDs.
process.env.SCOUT_URL_CAPTURE_PROTOCOL = 'http';

export default createPlaywrightConfig({
  testDir: '../../scout_saml_url_capture/ui/tests',
});
