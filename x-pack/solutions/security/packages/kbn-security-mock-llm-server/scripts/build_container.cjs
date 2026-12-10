/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Bundles the server into one file and puts it next to the Dockerfile, so the output directory is
// a complete build context for `docker build` or `gcloud run deploy --source`.

const Fs = require('fs');
const Path = require('path');
const { build } = require('esbuild');

const packageDir = Path.resolve(__dirname, '..');
const outDir = Path.resolve(packageDir, 'target/container');

const main = async () => {
  Fs.rmSync(outDir, { recursive: true, force: true });
  await build({
    stdin: {
      contents: "import { runContainer } from './src/container';\nvoid runContainer();\n",
      resolveDir: packageDir,
      loader: 'ts',
      sourcefile: 'container_entry.ts',
    },
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'cjs',
    outfile: Path.resolve(outDir, 'server.js'),
    tsconfig: Path.resolve(packageDir, 'tsconfig.json'),
    legalComments: 'none',
  });
  Fs.copyFileSync(Path.resolve(packageDir, 'Dockerfile'), Path.resolve(outDir, 'Dockerfile'));
  process.stdout.write(`Container build context written to ${outDir}\n`);
};

main().catch((error) => {
  process.stderr.write(`${error.stack ?? error}\n`);
  process.exitCode = 1;
});
