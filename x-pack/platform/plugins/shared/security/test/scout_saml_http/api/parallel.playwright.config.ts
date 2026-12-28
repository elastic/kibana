/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPlaywrightConfig } from '@kbn/scout';

// The same specs as `scout_saml`, run against the servers of the `saml_http` set (plain HTTP). Scout
// reads the server set from the `scout_saml_http` directory of this file, so only the configs live here.
//
// The specs name the protocol in their titles, and Scout builds a test ID from the file path and the
// title, so the label is set before the specs load. Scout also decides that a manifest is outdated from
// the git hash of this folder alone, so editing a spec in `scout_saml` does not refresh the manifest of
// `scout_saml_http` until a file here changes. The specs always run from the live files.
process.env.SCOUT_SAML_PROTOCOL = 'http';

export default createPlaywrightConfig({
  testDir: '../../scout_saml/api/parallel_tests',
  workers: 3,
});
