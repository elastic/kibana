/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { execFileSync } from 'node:child_process';
import { ftrManifest } from '../pipeline-utils/ci-stats/pick_test_group_run_order/ftr_manifests.ts';
import {
  FTR_WORKLOADS,
  getFtrWorkloadEntries,
} from '../pipeline-utils/ci-stats/pick_test_group_run_order/ftr_workloads.ts';
import { ftrTestChannels } from '../pipeline-utils/ci-stats/pick_test_group_run_order/test_channels.ts';

const [name, ...args] = process.argv.slice(2);
const workload = FTR_WORKLOADS.find((id) => id === name);
if (!workload) throw new Error(`Unknown FTR workload: ${name}`);

const configs = getFtrWorkloadEntries(ftrManifest.entries.enabled(), [workload])
  .filter(({ testChannels }) => !testChannels.isDisjointFrom(ftrTestChannels.default))
  .map(({ path }) => path);

if (args.includes('--list')) {
  console.log(JSON.stringify(configs));
} else if (configs.length) {
  execFileSync(
    process.execPath,
    ['scripts/functional_tests', ...configs.flatMap((path) => ['--config', path]), ...args],
    { stdio: 'inherit' }
  );
}
