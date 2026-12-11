/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import execa from 'execa';
import chalk from 'chalk';
import { ToolingLog } from '@kbn/tooling-log';

import { Config, createRunner } from './lib';
import * as Tasks from './tasks';

export interface BuildOptions {
  isRelease: boolean;
  dockerContextUseLocalArtifact: boolean | null;
  dockerCrossCompile: boolean;
  dockerNamespace: string | null;
  dockerPush: boolean;
  dockerTag: string | null;
  dockerTagQualifier: string | null;
  downloadFreshNode: boolean;
  forceNodePointerCompression: boolean;
  downloadCloudDependencies: boolean;
  initialize: boolean;
  createGenericFolders: boolean;
  createPlatformFolders: boolean;
  createArchives: boolean;
  createCdnAssets: boolean;
  createRpmPackage: boolean;
  createDebPackage: boolean;
  createDockerUBI: boolean;
  createDockerWolfi: boolean;
  createDockerCloud: boolean;
  createDockerCloudFIPS: boolean;
  createDockerServerless: boolean;
  createDockerContexts: boolean;
  createDockerFIPS: boolean;
  versionQualifier: string | undefined;
  targetAllPlatforms: boolean;
  targetServerlessPlatforms: boolean;
  targetCloudPlatforms: boolean;
  skipFipsProvider: boolean;
  skipServerless: boolean;
  skipDockerImageArchive: boolean;
  tarZstd: boolean;
  withExamplePlugins: boolean;
  withTestPlugins: boolean;
  eprRegistry: 'production' | 'snapshot';
}

export async function buildDistributables(log: ToolingLog, options: BuildOptions): Promise<void> {
  if (options.tarZstd) {
    try {
      await execa('zstd', ['--version']);
    } catch {
      throw new Error('--tar-zstd requires zstd to be installed.');
    }
  }

  log.verbose('building distributables with options:', options);

  log.write(`--- ${chalk`{dim [ global ]}`} Kibana build tasks`);

  const config = await Config.create(options);
  const globalRun = createRunner({ config, log });
  const createConcurrentRunner = () => {
    const isolatedLog = new ToolingLog();
    isolatedLog.setWriters(log.getWriters());
    return createRunner({ config, log: isolatedLog });
  };
  const startBackground = (fn: () => Promise<void>) => {
    // Attach a rejection handler immediately so a background failure before await
    // does not trigger unhandledRejection while foreground tasks are still running.
    const promise = fn();
    promise.catch(() => {});
    let done = false;
    return {
      wait: async () => {
        if (done) return;
        done = true;
        await promise;
      },
      settle: async () => {
        if (done) return;
        done = true;
        await promise.catch(() => {});
      },
    };
  };
  const artifactTasks = [];

  let nodeBuilds: ReturnType<typeof startBackground> | undefined;
  let platformAssertions: ReturnType<typeof startBackground> | undefined;

  try {
    /**
     * verify, reset, and initialize the build environment
     */
    if (options.initialize) {
      await globalRun(Tasks.VerifyEnv);
      await globalRun(Tasks.Clean);
      // Node binaries are only read starting at CreateNoticeFile / CreateArchivesSources,
      // so overlap their download and extraction with package and bundle builds.
      const nodeRun = createConcurrentRunner();
      nodeBuilds = startBackground(async () => {
        await nodeRun(
          options.downloadFreshNode ? Tasks.DownloadNodeBuilds : Tasks.VerifyExistingNodeBuilds
        );
        await nodeRun(Tasks.ExtractNodeBuilds);
      });
    }

    /**
     * run platform-generic build tasks
     */
    if (options.createGenericFolders) {
      await globalRun(Tasks.CopyLegacySource);

      await globalRun(Tasks.CreateEmptyDirsAndFiles);
      await globalRun(Tasks.CreateReadme);
      await globalRun(Tasks.BuildPackages);
      await globalRun(Tasks.AssertPackageEntryPoints);
      await globalRun(Tasks.ReplaceFavicon);

      // BuildBundles compiles client bundles from repo source into target/public/bundles and shared asset dirs;
      // CreatePackageJson walks built server entries and writes package.json / pnpm-workspace.yaml.
      await Promise.all([
        globalRun(Tasks.BuildBundles),
        createConcurrentRunner()(Tasks.CreatePackageJson),
      ]);

      await globalRun(Tasks.InstallDependencies);

      await nodeBuilds?.wait();

      // Run on all source files — **/packages need to be read before DeletePackagesFromBuildRoot.
      // These three tasks touch disjoint outputs (shared_built_assets, NOTICE.txt, x-pack/NOTICE.txt).
      await Promise.all([
        globalRun(Tasks.GeneratePackagesOptimizedAssets),
        createConcurrentRunner()(Tasks.CreateNoticeFile),
        createConcurrentRunner()(Tasks.CreateXPackNoticeFile),
      ]);

      await globalRun(Tasks.DeletePackagesFromBuildRoot);

      await globalRun(Tasks.UpdateLicenseFile);
      await globalRun(Tasks.RemovePackageJsonDeps);
      await globalRun(Tasks.CleanPackageManagerRelatedFiles);
      await globalRun(Tasks.CleanExtraFilesFromModules);

      await globalRun(Tasks.CleanEmptyFolders);
      await globalRun(Tasks.FetchAgentVersionsList);
    }

    await nodeBuilds?.wait();

    /**
     * copy generic build outputs into platform-specific build
     * directories and perform platform/architecture-specific steps
     */
    if (options.createPlatformFolders) {
      await globalRun(Tasks.CreateArchivesSources);
      await globalRun(Tasks.BundleProductDocArtifacts);
      await globalRun(Tasks.InstallChromium);
      await globalRun(Tasks.CopyBinScripts);
      await globalRun(Tasks.CleanNodeBuilds);
      if (!options.skipFipsProvider) {
        await globalRun(Tasks.BundleFipsProvider);
      }
      await globalRun(Tasks.CreateDistributionDefaults);

      // Read-only assertions on the build directory; run concurrently and overlap with CreateArchives.
      platformAssertions = startBackground(async () => {
        await Promise.all([
          createConcurrentRunner()(Tasks.AssertFileTime),
          createConcurrentRunner()(Tasks.AssertPathLength),
          createConcurrentRunner()(Tasks.AssertNoUUID),
        ]);
      });
    }
    // control w/ --skip-cdn-assets
    if (options.createCdnAssets) {
      await globalRun(Tasks.CreateCdnAssets);
    }

    /**
     * package platform-specific builds into archives
     * or os-specific packages in the target directory
     */
    if (options.createArchives) {
      // control w/ --skip-archives
      await globalRun(Tasks.CreateArchives);
    }

    await platformAssertions?.wait();
  } finally {
    await nodeBuilds?.settle();
    await platformAssertions?.settle();
  }

  if (
    options.downloadCloudDependencies &&
    (options.createDockerCloud || options.createDockerCloudFIPS)
  ) {
    // control w/ --skip-cloud-dependencies-download
    await globalRun(Tasks.DownloadCloudDependencies);
  }

  if (options.createDebPackage || options.createRpmPackage) {
    await globalRun(Tasks.CreatePackageConfig);

    if (options.createDebPackage) {
      // control w/ --deb or --skip-os-packages
      artifactTasks.push(Tasks.CreateDebPackageX64);
      artifactTasks.push(Tasks.CreateDebPackageARM64);
    }
    if (options.createRpmPackage) {
      // control w/ --rpm or --skip-os-packages
      artifactTasks.push(Tasks.CreateRpmPackage(config.getPlatform('linux', 'x64')));
      artifactTasks.push(Tasks.CreateRpmPackage(config.getPlatform('linux', 'arm64')));
    }
  }

  if (options.createDockerUBI) {
    // control w/ --docker-images or --skip-docker-ubi or --skip-os-packages
    artifactTasks.push(Tasks.CreateDockerUBIX64);
    artifactTasks.push(Tasks.CreateDockerUBIARM64);
  }

  if (options.createDockerWolfi) {
    // control w/ --docker-images or --skip-docker-wolfi or --skip-os-packages
    artifactTasks.push(Tasks.CreateDockerWolfiX64);
    artifactTasks.push(Tasks.CreateDockerWolfiARM64);
  }

  if (options.createDockerCloud) {
    // control w/ --docker-images and --skip-docker-cloud
    artifactTasks.push(Tasks.CreateDockerCloudX64);
    artifactTasks.push(Tasks.CreateDockerCloudARM64);
  }

  if (options.createDockerServerless) {
    // control w/ --docker-images and --skip-docker-serverless
    artifactTasks.push(Tasks.CreateDockerServerless('x64'));
    artifactTasks.push(Tasks.CreateDockerServerless('aarch64'));
  }

  if (options.createDockerFIPS) {
    // control w/ --docker-images or --skip-docker-fips or --skip-os-packages
    artifactTasks.push(Tasks.CreateDockerFIPSX64);
  }

  if (options.createDockerCloudFIPS) {
    // control w/ --docker-images and --skip-docker-cloud-fips
    artifactTasks.push(Tasks.CreateDockerCloudFIPSX64);
    artifactTasks.push(Tasks.CreateDockerCloudFIPSARM64);
  }

  if (options.createDockerContexts) {
    // control w/ --skip-docker-contexts
    artifactTasks.push(Tasks.CreateDockerContexts);
  }

  const results = await Promise.allSettled(
    // createRunner for each task to ensure each task gets its own Build instance
    artifactTasks.map(async (task) => await createRunner({ config, log, bufferLogs: true })(task))
  );

  log.write('--- Finalizing Kibana artifacts');

  if (results.some((result) => result.status === 'rejected')) {
    throw new Error('One or more artifact tasks failed. Check the logs for details.');
  }

  /**
   * finalize artifacts by writing sha1sums of each into the target directory
   */
  await globalRun(Tasks.WriteShaSums);
}
