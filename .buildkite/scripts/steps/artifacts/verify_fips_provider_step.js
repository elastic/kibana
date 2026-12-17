/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// TEMPORARY, remove before review: runs the real BundleFipsProvider against the native ARM64
// provider step, to exercise the step polling, artifact download, and unpacking in Buildkite.

require('@kbn/setup-node-env');

const { createHash } = require('crypto');
const { readFileSync } = require('fs');
const { execFileSync } = require('child_process');
const { ToolingLog } = require('@kbn/tooling-log');
const { Build, Config } = require('@kbn/dev/build/lib');
const { BundleFipsProvider } = require('@kbn/dev/build/tasks/fips/bundle_fips_provider_task');

(async () => {
  const log = new ToolingLog({ level: 'debug', writeTo: process.stdout });
  let usedNativeProvider = false;
  log.setWriters([
    ...log.getWriters(),
    {
      write: (msg) => {
        if (msg.args.join(' ').includes('FIPS provider built natively by step')) {
          usedNativeProvider = true;
        }
        return false;
      },
    },
  ]);

  const config = await Config.create({
    isRelease: false,
    targetAllPlatforms: true,
    targetServerlessPlatforms: false,
    targetCloudPlatforms: false,
    skipServerless: true,
    dockerContextUseLocalArtifact: null,
    dockerCrossCompile: true,
    dockerNamespace: null,
    dockerTag: null,
    dockerTagQualifier: null,
    dockerPush: false,
    withExamplePlugins: false,
    withTestPlugins: false,
    downloadFreshNode: false,
  });
  const build = new Build(config);

  const start = Date.now();
  await BundleFipsProvider.run(config, log, build);
  const seconds = Math.round((Date.now() - start) / 1000);

  const lines = [
    `BundleFipsProvider: **${seconds}s**, native ARM64 step used: **${usedNativeProvider}**`,
  ];
  for (const architecture of ['x64', 'arm64']) {
    const fipsRoot = build.resolvePathForPlatform(
      config.getPlatform('linux', architecture),
      'node/fips'
    );
    const module = readFileSync(`${fipsRoot}/modules/fips.so`);
    const sha512 = createHash('sha512').update(module).digest('hex');
    const manifest = JSON.parse(readFileSync(`${fipsRoot}/manifest.json`, 'utf8'));
    if (manifest.moduleSha512 !== sha512) throw new Error(`manifest mismatch for ${architecture}`);
    lines.push(
      `* \`${architecture}\`: e_machine ${module.readUInt16LE(18)}, ${module.length} bytes, sha512 \`${sha512.slice(0, 16)}\``
    );
    console.log(
      architecture,
      execFileSync('ls', ['-la', fipsRoot, `${fipsRoot}/modules`, `${fipsRoot}/config`], {
        encoding: 'utf8',
      })
    );
  }
  console.log(lines.join('\n'));
  execFileSync('buildkite-agent', [
    'annotate',
    '--context',
    'fips-provider-step',
    '--style',
    'info',
    `${lines.join('\n')}\n`,
  ]);

  if (!usedNativeProvider) {
    throw new Error('BundleFipsProvider fell back to the emulated ARM64 build');
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
