/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FullConfig, Reporter, Suite } from '@playwright/test/reporter';
import { ToolingLog } from '@kbn/tooling-log';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from '@kbn/repo-info';
import { testChannels } from '@kbn/scout-info';
import { computeTestID } from '../../../helpers/test_id_generator';
import type { ScoutTestConfig } from '../../../registry';
import { testConfig } from '../../../registry';

export class ScoutManifestUpdater implements Reporter {
  readonly log: ToolingLog;
  scoutConfig!: ScoutTestConfig;

  constructor() {
    this.log = new ToolingLog({
      level: 'info',
      writeTo: process.stdout,
    });
  }

  onBegin(config: FullConfig, suite: Suite): void {
    if (!config.configFile) {
      throw new Error('Playwright configFile path is required to update Scout manifest');
    }
    this.scoutConfig = testConfig.fromPath(config.configFile);

    const testChannelsFromConfig = config.metadata?.scout?.testChannels;

    if (testChannelsFromConfig instanceof Array && testChannelsFromConfig.length === 0) {
      throw new Error(
        'Invalid test channels definition in test config;' +
          ' if test channels are provided in metadata, at least one test channel must be specified'
      );
    }

    this.scoutConfig.manifest.testChannels = testChannelsFromConfig ?? testChannels.default;
    this.scoutConfig.manifest.tests = suite.allTests().map((test) => {
      // Title path
      //  [0] Root suite
      //  [1] Project
      //  [2] Test file
      //  [3] Suite file
      //  [4] Individual test title
      const title = test.titlePath().slice(3).join(' ');
      const testFilePath = path.relative(REPO_ROOT, test.location.file);

      return {
        id: computeTestID(testFilePath, title),
        title,
        expectedStatus: test.expectedStatus,
        tags: test.tags,
        location: {
          file: testFilePath,
          line: test.location.line,
          column: test.location.column,
        },
      };
    });
  }

  async onExit(): Promise<void> {
    mkdirSync(path.dirname(this.scoutConfig.manifest.path), { recursive: true });

    writeFileSync(
      this.scoutConfig.manifest.path,
      JSON.stringify(
        {
          testChannels: this.scoutConfig.manifest.testChannels,
          tests: this.scoutConfig.manifest.tests,
        },
        null,
        2
      )
    );
  }
}
