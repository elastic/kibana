/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPlaywrightConfig } from '@kbn/scout';

// The same specs as `scout_oidc`, run against the servers of the `oidc_http` set (plain HTTP). Scout
// reads the server set from the `scout_oidc_http` directory of this file, so only the config lives here.
//
// The specs name the protocol in their titles, and Scout builds a test ID from the file path and the
// title, so the variant is set before the specs load. Scout also decides that a manifest is outdated from
// the git hash of this folder alone, so editing a spec in `scout_oidc` does not refresh the manifest of
// `scout_oidc_http` until a file here changes. The specs always run from the live files.
process.env.SCOUT_OIDC_VARIANT = 'http';

export default createPlaywrightConfig({
  testDir: '../../scout_oidc/api/tests',
});
