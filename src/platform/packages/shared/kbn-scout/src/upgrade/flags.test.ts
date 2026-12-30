/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { FlagsReader } from '@kbn/dev-cli-runner';
import { DEFAULT_UPGRADE_BASE_VERSION } from './constants';
import { parseRunUpgradeTestsFlags } from './flags';

const UPGRADE_CONFIG = 'x-pack/plugins/foo/test/scout_upgrade/api/playwright.config.ts';

describe('parseRunUpgradeTestsFlags', () => {
  it('requires a config', () => {
    const flags = new FlagsReader({ baseVersion: DEFAULT_UPGRADE_BASE_VERSION });

    expect(() => parseRunUpgradeTestsFlags(flags)).toThrow(/'--config' is required/);
  });

  it('rejects a config outside a scout_upgrade folder', () => {
    const flags = new FlagsReader({
      config: 'x-pack/plugins/foo/test/scout/api/playwright.config.ts',
      baseVersion: DEFAULT_UPGRADE_BASE_VERSION,
    });

    expect(() => parseRunUpgradeTestsFlags(flags)).toThrow(/Not an upgrade config/);
  });

  it('accepts repeated and comma-separated configs', () => {
    const otherConfig = 'src/platform/plugins/bar/test/scout_upgrade/api/playwright.config.ts';
    const flags = new FlagsReader({
      config: [`${UPGRADE_CONFIG}, ./${otherConfig}`],
      baseVersion: '8.19.20',
      baseKibanaInstallDir: '/builds/kibana-8.19.20',
    });

    expect(parseRunUpgradeTestsFlags(flags)).toEqual(
      expect.objectContaining({
        configPaths: [UPGRADE_CONFIG, otherConfig],
        baseVersion: '8.19.20',
        baseKibanaInstallDir: '/builds/kibana-8.19.20',
        kibanaInstallDir: undefined,
      })
    );
  });
});
