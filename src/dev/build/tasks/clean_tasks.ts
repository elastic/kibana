/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Fsp from 'fs/promises';
import Path from 'path';
import { getPackages } from '@kbn/repo-packages';
import { REPO_ROOT } from '@kbn/repo-info';
import { asyncForEachWithLimit } from '@kbn/std';
import type { ToolingLog } from '@kbn/tooling-log';
import type { Task, GlobalTask, Build } from '../lib';
import { deleteAll, deleteEmptyFolders, read, scanDelete } from '../lib';
import { getLocalFileDependencyPaths } from './local_file_dependencies';

export const Clean: GlobalTask = {
  global: true,
  description: 'Cleaning artifacts from previous builds',

  async run(config, log) {
    await deleteAll(
      [
        config.resolveFromRepo('build'),
        config.resolveFromRepo('target'),
        config.downloadFreshNode ? config.resolveFromRepo('.node_binaries') : [],
      ].flat(),
      log
    );
  },
};

export const CleanPackageManagerRelatedFiles: Task = {
  description: 'Cleaning package manager related files from the build folder',

  async run(config, log, build) {
    const localDependencyFiles = getLocalFileDependencyPaths(
      config.getKibanaPkg(),
      await read(config.resolveFromRepo('pnpm-workspace.yaml'))
    );
    await deleteAll(
      [
        build.resolvePath('pnpm-lock.yaml'),
        build.resolvePath('pnpm-workspace.yaml'),
        build.resolvePath('.npmrc'),
        ...localDependencyFiles.map((path) => build.resolvePath(path)),
      ],
      log
    );
  },
};

export const CleanExtraFilesFromModules: Task = {
  description: 'Cleaning tests, examples, docs, etc. from node_modules',

  async run(config, log, build) {
    log.info(
      'Deleted %d files',
      await scanDelete(build.resolvePath('node_modules'), {
        match: [
          '!@kbn/**',

          // tests
          '**/test',
          '**/tests',
          '**/jest.config.js',
          '**/__tests__',
          '**/*.test.js',
          '**/*.snap',
          '**/coverage',

          // docs
          '**/doc',
          '!**/yaml/dist/**/doc', // yaml package store code under doc https://github.com/eemeli/yaml/issues/384
          '**/docs',
          '**/README',
          '**/CONTRIBUTING.md',
          '**/README.*',

          '**/History.md',
          '**/HISTORY.md',
          '**/history.md',
          '**/CHANGELOG.md',
          '**/Changelog.md',
          '**/changelog.md',

          '**/CODE_OF_CONDUCT.md',

          // examples
          '**/example',
          '**/examples',
          '**/demo',
          '**/samples',

          // bins
          '**/.bin',
          '**/bin',

          // prebuilt Thick-mode binaries; the Oracle connector uses Thin mode, which loads none of them
          '**/oracledb/build',

          // optional ssh2 crypto binding; the connector runs on the pure JavaScript implementation
          '**/ssh2/lib/protocol/crypto/build',

          // linters
          '**/.eslintrc',
          '**/.eslintrc.js',
          '**/.eslintrc.yml',
          '**/.eslintrc.json',
          '**/.eslintignore',
          '**/.jshintignore',
          '**/.prettierrc',
          '**/.prettierrc.js',
          '**/.prettierrc.yaml',
          '**/.prettierrc.yml',
          '**/.jshintrc',
          '**/.babelrc',
          '**/.babelrc.js',
          '**/.jscs.json',
          '**/.lint',
          '**/.jscsrc',
          '**/.nycrc',
          '**/.taprc',

          // hints
          '**/*.flow',
          '**/*.webidl',
          '**/*.map',
          '**/@types',

          // scripts
          '**/*.sh',
          '**/*.bat',
          '**/*.exe',
          '**/Gruntfile.js',
          '**/gulpfile.js',
          '**/Makefile',

          // untranspiled sources, tranpiler configs
          '**/*.coffee',
          '**/*.scss',
          '**/*.sass',
          '**/*.ts',
          '**/*.text',
          '**/*.tsx',
          '**/tsconfig.json',
          '**/.tsbuildinfo',
          '**/babel.config.*',

          // editors
          '**/.editorconfig',
          '**/.vscode',
          '**/.idea',

          // git
          '**/.git',
          '**/.github',
          '**/.gitattributes',
          '**/.gitkeep',
          '**/.gitempty',
          '**/.gitmodules',
          '**/.keep',
          '**/.empty',
          '**/.patch',

          // ci
          '**/.travis.yml',
          '**/.gitlab-ci.yml',
          '**/circle.yml',
          '**/.coveralls.yml',
          '**/.istanbul.yml',
          '**/.appveyor.yml',
          '**/.zuul.yml',
          '**/.codeclimate.yml',
          '**/.codecov.yml',
          '**/.airtap.yml',
          '**/.gitpod.yml',
          '**/karma.conf.ci.js',
          '**/karma.conf.js',
          '**/karma-ci.conf.js',

          // metadata
          '**/package-lock.json',
          '**/component.json',
          '**/bower.json',
          '**/yarn.lock',
          '**/pnpm-lock.yaml',

          // nested package manager artifacts (e.g. pnpm virtual store leaked into published packages)
          '**/.pnpm',

          // misc
          '**/.*ignore',
          '**/*.log',
          '**/.nvmrc',
          '**/.DS_Store',
          '**/Dockerfile',
          '**/docker-compose.yml',

          // images, archives, random files for other languages
          '**/*.{png,jpg,jpeg,gif,webp,zip,7z,rar,tar,tgz,gz,cc,pl,py,gz,h,xml,html}',

          '**/*.development.js',
          '**/*.dev.js',
          '**/benchmark',
          '**/benchmarks',
          '**/benchmark.js',
          '**/benchmarks.js',

          '**/@elastic/eui/es',
          '**/@elastic/eui/test-env',
          '**/@elastic/eui/optimize',
          '**/@elastic/eui/i18ntokens.json',
        ],
        matchOptions: {
          caseInsensitive: true,
        },
      })
    );
  },
};

export const CleanEmptyFolders: Task = {
  description: 'Cleaning all empty folders recursively',

  async run(config, log, build) {
    // Delete every single empty folder from
    // the distributable except the plugins
    // and data folder.
    await deleteEmptyFolders(log, build.resolvePath('.'), [
      build.resolvePath('plugins'),
      build.resolvePath('data'),
      build.resolvePath('logs'),
    ]);
  },
};

export const DeletePackagesFromBuildRoot: Task = {
  description: 'Deleting package source directories as they are now installed as node_modules',
  async run(config, log, build) {
    // Under the hoisted linker pnpm links local @kbn/* packages into node_modules
    // as symlinks back to their in-build source dirs. Replace those with real
    // copies first, otherwise deleting the sources below leaves dangling links
    // that the later scanCopy (CreateArchivesSources) follows and fails on.
    await materializeWorkspaceSymlinks(build, log);

    await deleteAll(
      getPackages(REPO_ROOT).map((pkg) => build.resolvePath(pkg.normalizedRepoRelativeDir)),
      log
    );
  },
};

async function materializeWorkspaceSymlinks(build: Build, log: ToolingLog) {
  const nodeModules = build.resolvePath('node_modules');
  let materialized = 0;

  await asyncForEachWithLimit(getPackages(REPO_ROOT), 20, async (pkg) => {
    const linkPath = build.resolvePath('node_modules', pkg.id);

    const stat = await Fsp.lstat(linkPath).catch(() => undefined);
    if (!stat?.isSymbolicLink()) return;

    // Only materialize links that escape node_modules (i.e. point at source we're
    // about to delete). Links that stay inside node_modules are self-contained.
    const target = await Fsp.realpath(linkPath).catch(() => undefined);
    if (!target || isInside(nodeModules, target)) return;

    const tmpPath = `${linkPath}.materialized`;
    await Fsp.rm(tmpPath, { recursive: true, force: true });
    await Fsp.cp(target, tmpPath, { recursive: true, dereference: true });
    await Fsp.rm(linkPath);
    await Fsp.rename(tmpPath, linkPath);
    materialized += 1;
  });

  log.debug(`Materialized ${materialized} workspace package symlink(s) into real copies`);
}

function isInside(parent: string, child: string) {
  const rel = Path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !Path.isAbsolute(rel));
}
