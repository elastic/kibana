/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'fs';
import { dirname, extname, join, relative } from 'path';
import { fileURLToPath } from 'url';
import { transform } from '@swc/core';
import Mustache from 'mustache';
import {
  BENCH_IMAGE_TAG,
  MOCK_FULL_KIBANA_PREFIX,
  REPO_ROOT,
  runCommand,
  runDocker,
} from './docker_utils.mjs';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));

const THIRD_PARTY_ROOTS = [
  '@elastic/ecs',
  '@grpc/grpc-js',
  '@opentelemetry/api',
  '@opentelemetry/exporter-metrics-otlp-grpc',
  '@opentelemetry/otlp-transformer',
  '@swc/helpers',
  'fast-deep-equal',
  'lodash',
  'node-forge',
  'semver',
  'uuid',
  'yaml',
];

const KBN_PACKAGES_TO_TRANSPILE = [
  {
    name: '@kbn/migrator-preflight-server',
    srcDir: 'src/platform/packages/private/kbn-migrator-preflight-server',
    includeSubdirs: ['src'],
    includeRootFiles: ['index.ts', 'package.json'],
  },
  {
    name: '@kbn/core-saved-objects-utils-server',
    srcDir: 'src/core/packages/saved-objects/utils-server',
    includeSubdirs: ['src'],
    includeRootFiles: ['index.ts', 'package.json'],
  },
  {
    name: '@kbn/projects-solutions-groups',
    srcDir: 'src/platform/packages/private/kbn-projects-solutions-groups',
    includeSubdirs: ['src'],
    includeRootFiles: ['index.ts', 'package.json'],
  },
  {
    name: '@kbn/crypto',
    srcDir: 'src/platform/packages/shared/kbn-crypto',
    includeSubdirs: ['src'],
    includeRootFiles: ['index.ts', 'package.json'],
  },
  {
    name: '@kbn/repo-info',
    srcDir: 'src/platform/packages/shared/kbn-repo-info',
    includeSubdirs: [],
    includeRootFiles: ['index.js', 'package.json'],
  },
  {
    name: '@kbn/safer-lodash-set',
    srcDir: 'src/platform/packages/shared/kbn-safer-lodash-set',
    includeSubdirs: ['lodash', 'fp'],
    includeRootFiles: ['index.js', 'set.js', 'setWith.js', 'package.json'],
  },
  {
    name: '@kbn/setup-node-env',
    srcDir: 'src/setup_node_env',
    includeSubdirs: ['harden'],
    includeRootFiles: ['package.json'],
  },
  {
    name: '@kbn/cli',
    srcDir: 'src/cli',
    includeSubdirs: ['migrator_preflight', 'keystore/lib'],
    includeRootFiles: ['package.json'],
  },
];

const isExcludedSourceFile = (name) =>
  name.includes('.test.') ||
  name.includes('.mock.') ||
  name.endsWith('.d.ts') ||
  name === 'test_helpers.ts' ||
  name === 'dev.js';

const walkFiles = (dirPath) => {
  if (!existsSync(dirPath)) {
    return [];
  }
  return readdirSync(dirPath, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      return walkFiles(full);
    }
    return isExcludedSourceFile(entry.name) ? [] : [full];
  });
};

const transpileFileToCjs = async (srcFile, destFile) => {
  mkdirSync(dirname(destFile), { recursive: true });
  const ext = extname(srcFile);
  if (ext !== '.ts' && ext !== '.js') {
    cpSync(srcFile, destFile);
    return;
  }
  const source = readFileSync(srcFile, 'utf8');
  const result = await transform(source, {
    filename: srcFile,
    swcrc: false,
    configFile: false,
    jsc: {
      parser: {
        syntax: ext === '.ts' ? 'typescript' : 'ecmascript',
        tsx: false,
        decorators: true,
      },
      transform: { legacyDecorator: true, decoratorMetadata: true },
      target: 'es2022',
      keepClassNames: true,
      externalHelpers: true,
    },
    sourceMaps: false,
    inlineSourcesContent: false,
    module: { type: 'commonjs' },
    minify: false,
  });
  const outPath = ext === '.ts' ? `${destFile.slice(0, -3)}.js` : destFile;
  writeFileSync(outPath, result.code, 'utf8');
};

const transpileKbnPackages = async (nodeModulesDir) => {
  await Promise.all(
    KBN_PACKAGES_TO_TRANSPILE.map(async (pkg) => {
      const absSrcRoot = join(REPO_ROOT, pkg.srcDir);
      const destPkgDir = join(nodeModulesDir, pkg.name);
      mkdirSync(destPkgDir, { recursive: true });

      const rootFiles = pkg.includeRootFiles
        .map((rel) => join(absSrcRoot, rel))
        .filter((abs) => existsSync(abs));
      const subdirFiles = pkg.includeSubdirs.flatMap((sub) => walkFiles(join(absSrcRoot, sub)));
      const allFiles = [...rootFiles, ...subdirFiles];

      await Promise.all(
        allFiles.map((absFile) => {
          const rel = relative(absSrcRoot, absFile);
          return transpileFileToCjs(absFile, join(destPkgDir, rel));
        })
      );
    })
  );
};

const collectTransitiveDeps = (roots) => {
  const visited = new Set();
  const visit = (name) => {
    if (visited.has(name)) {
      return;
    }
    const pkgJsonPath = join(REPO_ROOT, 'node_modules', name, 'package.json');
    if (!existsSync(pkgJsonPath)) {
      return;
    }
    visited.add(name);
    const pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf8'));
    Object.keys(pkg.dependencies ?? {}).forEach(visit);
  };
  roots.forEach(visit);
  return [...visited];
};

const copyThirdPartyModules = (nodeModulesDir) => {
  const deps = collectTransitiveDeps(THIRD_PARTY_ROOTS);
  deps.forEach((name) => {
    const src = join(REPO_ROOT, 'node_modules', name);
    const dest = join(nodeModulesDir, name);
    mkdirSync(dirname(dest), { recursive: true });
    cpSync(src, dest, { recursive: true });
  });
};

const writeMockFullKibana = (nodeModulesDir) => {
  const targetDir = join(nodeModulesDir, '@kbn/cli/kibana');
  mkdirSync(targetDir, { recursive: true });
  const script = [
    `const marker = ${JSON.stringify(MOCK_FULL_KIBANA_PREFIX)};`,
    'const payload = {',
    '  argv: process.argv.slice(2),',
    '  nodeOptions: process.env.NODE_OPTIONS || "",',
    '  nodeEnv: process.env.NODE_ENV || "",',
    '  pid: process.pid,',
    '};',
    'process.stdout.write(marker + JSON.stringify(payload) + "\\n");',
    'const exitCode = Number(process.env.MOCK_FULL_KIBANA_EXIT_CODE ?? 0);',
    'process.exit(Number.isFinite(exitCode) ? exitCode : 0);',
    '',
  ].join('\n');
  writeFileSync(join(targetDir, 'dist.js'), script, 'utf8');
};

const renderBinScripts = (kibanaDir) => {
  const binDir = join(kibanaDir, 'bin');
  mkdirSync(binDir, { recursive: true });
  const templateVars = {
    linux: true,
    darwin: false,
    serverless: true,
    pointerCompression: true,
    forcePointerCompression: false,
  };
  ['kibana', 'kibana_env'].forEach((scriptName) => {
    const srcPath = join(REPO_ROOT, 'src/dev/build/tasks/bin/scripts', scriptName);
    const rendered = Mustache.render(readFileSync(srcPath, 'utf8'), templateVars);
    const outPath = join(binDir, scriptName);
    writeFileSync(outPath, rendered, 'utf8');
    chmodSync(outPath, 0o755);
  });
};

const copyConfigFiles = (kibanaDir) => {
  const srcConfigDir = join(REPO_ROOT, 'config');
  const destConfigDir = join(kibanaDir, 'config');
  mkdirSync(destConfigDir, { recursive: true });

  readdirSync(srcConfigDir)
    .filter((name) => /^serverless(\..+)?\.yml$/.test(name) || name === 'node.options')
    .forEach((name) => {
      cpSync(join(srcConfigDir, name), join(destConfigDir, name));
    });
};

const writeDistPackageJson = (kibanaDir, rootPkg, manifest) => {
  const distPkg = {
    name: 'kibana',
    version: rootPkg.version,
    branch: rootPkg.branch ?? 'main',
    build: {
      distributable: true,
      sha: manifest.commitSha,
      number: 1,
      date: new Date().toISOString(),
    },
  };
  writeFileSync(join(kibanaDir, 'package.json'), JSON.stringify(distPkg, null, 2), 'utf8');
};

const writeDockerfile = (ctxDir) => {
  const dockerfile = [
    'FROM node:24-slim',
    'RUN apt-get update -qq && \\',
    '    apt-get install -y -qq --no-install-recommends tini time && \\',
    '    rm -rf /var/lib/apt/lists/*',
    'COPY kibana /usr/share/kibana',
    'COPY kibana-docker /usr/local/bin/kibana-docker',
    'COPY mock_services.mjs /usr/local/bin/mock_services.mjs',
    'COPY mock_es_responses.mjs /usr/local/bin/mock_es_responses.mjs',
    'RUN chmod 0755 /usr/local/bin/kibana-docker && \\',
    '    mkdir -p /usr/share/kibana/node/default/bin /usr/share/kibana/data && \\',
    '    ln -sf /usr/local/bin/node /usr/share/kibana/node/default/bin/node && \\',
    '    chown -R 1000:0 /usr/share/kibana',
    'WORKDIR /usr/share/kibana',
    'ENV ELASTIC_CONTAINER=true',
    'ENV PATH=/usr/share/kibana/bin:$PATH',
    'ENTRYPOINT ["/bin/tini", "--"]',
    'CMD ["/usr/local/bin/kibana-docker"]',
    'USER 1000',
    '',
  ].join('\n');
  writeFileSync(join(ctxDir, 'Dockerfile'), dockerfile, 'utf8');
};

export const assembleAndBuildImage = async ({ workDir, imageTag = BENCH_IMAGE_TAG }) => {
  const ctxDir = join(workDir, 'docker_ctx');
  const kibanaDir = join(ctxDir, 'kibana');
  const nodeModulesDir = join(kibanaDir, 'node_modules');
  const configDefaultsDir = join(kibanaDir, 'config_defaults');
  const manifestPath = join(configDefaultsDir, 'migrator-manifest.json');

  mkdirSync(configDefaultsDir, { recursive: true });
  mkdirSync(nodeModulesDir, { recursive: true });

  await runCommand(
    'node',
    [join(REPO_ROOT, 'scripts/generate_migrator_manifest.js'), '--output', manifestPath],
    { throwOnError: true }
  );

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const rootPkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));

  await transpileKbnPackages(nodeModulesDir);
  copyThirdPartyModules(nodeModulesDir);
  writeMockFullKibana(nodeModulesDir);
  writeDistPackageJson(kibanaDir, rootPkg, manifest);
  copyConfigFiles(kibanaDir);
  renderBinScripts(kibanaDir);

  cpSync(
    join(
      REPO_ROOT,
      'src/dev/build/tasks/os_packages/docker_generator/resources/base/bin/kibana-docker'
    ),
    join(ctxDir, 'kibana-docker')
  );
  chmodSync(join(ctxDir, 'kibana-docker'), 0o755);
  cpSync(join(THIS_DIR, 'mock_services.mjs'), join(ctxDir, 'mock_services.mjs'));
  cpSync(join(THIS_DIR, 'mock_es_responses.mjs'), join(ctxDir, 'mock_es_responses.mjs'));
  writeDockerfile(ctxDir);

  await runDocker(['build', '--platform', 'linux/arm64', '-t', imageTag, ctxDir], {
    throwOnError: true,
  });

  return { imageTag, manifest, rootPackageVersion: rootPkg.version };
};
