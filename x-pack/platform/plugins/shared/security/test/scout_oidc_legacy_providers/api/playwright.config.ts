/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPlaywrightConfig } from '@kbn/scout';

// The authorization code flow specs of `scout_oidc`, run against the servers of the
// `oidc_legacy_providers` set (plain HTTP, legacy provider format). Scout reads the server set from the
// `scout_oidc_legacy_providers` directory of this file, so only the config lives here.
//
// The legacy format has one OIDC realm, so the implicit flow and multiple realm specs, which need the
// providers `oidc_implicit` and `oidc2`, do not run here.
//
// The specs name the variant in their titles, and Scout builds a test ID from the file path and the
// title, so the variant is set before the specs load. Scout also decides that a manifest is outdated from
// the git hash of this folder alone, so editing a spec in `scout_oidc` does not refresh the manifest of
// `scout_oidc_legacy_providers` until a file here changes. The specs always run from the live files.
process.env.SCOUT_OIDC_VARIANT = 'legacy';

const config: ReturnType<typeof createPlaywrightConfig> = {
  ...createPlaywrightConfig({
    testDir: '../../scout_oidc/api/tests',
  }),
  testIgnore: ['**/oidc_implicit_*.spec.ts', '**/oidc_multiple_realms.spec.ts'],
};

export default config;
