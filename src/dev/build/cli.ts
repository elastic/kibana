/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { resolve } from 'path';

import dedent from 'dedent';
import chalk from 'chalk';

import { buildDistributables } from './build_distributables';
import { isErrorLogged } from './lib';
import { readCliArgs } from './args';

// ensure the cwd() is always the repo root
process.chdir(resolve(__dirname, '../../../'));

const { showHelp, unknownFlags, log, buildOptions } = readCliArgs(process.argv);

if (unknownFlags.length) {
  const pluralized = unknownFlags.length > 1 ? 'flags' : 'flag';
  log.error(`Unknown ${pluralized}: ${unknownFlags.join(', ')}`);
}

if (showHelp) {
  log.write(
    dedent(chalk`
      {dim usage:} node scripts/build

      build the Kibana distributable

      options:
        --all-platforms                      {dim Produce archives for all platforms, not just this one}
        --cloud                              {dim Only build the cloud packages}
        --deb                                {dim Only build the deb packages}
        --docker-context-use-local-artifact  {dim Use a local artifact when building the Docker context}
        --docker-contexts                    {dim Only build the Docker build contexts}
        --docker-cross-compile               {dim Produce arm64 and amd64 Docker images and cloud/serverless archives}
        --docker-images                      {dim Only build the Docker images}
        --docker-namespace                   {dim Specify the registry namespace for image pushing}
        --docker-push                        {dim Enable pushing after building each docker image}
        --docker-tag                         {dim Specify the tag to use for the images, default is version}
        --docker-tag-qualifier               {dim Qualifier to append to the docker tag}
        --docker-upgrade-base-packages       {dim Upgrade all base image packages (microdnf/apk) during docker builds}
        --epr-registry                       {dim Specify the EPR registry to use for Fleet packages, 'production' or 'snapshot'}
        --force-node-pointer-compression     {dim Bundle and run only the pointer compression Node.js variant on Linux}
        --no-debug                           {dim Turn off debug logging}
        --release                            {dim Produce a release-ready distributable}
        --rpm                                {dim Only build the rpm packages}
        --serverless                         {dim Only build the serverless packages}
        --skip-archives                      {dim Don't produce tar/zip archives}
        --skip-cloud-dependencies-download   {dim Don't download cloud dependencies}
        --skip-cdn-assets                    {dim Don't build CDN assets}
        --skip-docker-cloud                  {dim Don't build the docker cloud image}
        --skip-docker-cloud-fips             {dim Don't build the docker cloud fips image}
        --skip-docker-contexts               {dim Don't produce docker image contexts}
        --skip-docker-fips                   {dim Don't build the docker fips image}
        --skip-docker-image-archive          {dim Don't save built docker images as .tar.gz archives}
        --skip-docker-serverless             {dim Don't build the docker serverless image}
        --skip-docker-ubi                    {dim Don't build the docker ubi image}
        --skip-docker-wolfi                  {dim Don't build the docker wolfi image}
        --skip-fips-provider                 {dim Skip building and bundling the OpenSSL FIPS provider}
        --skip-initialize                    {dim Skip environment cleanup and verification}
        --skip-generic-folders               {dim Skip building package, plugins, etc from source}
        --skip-platform-folders              {dim Skip platform specific folder creation and operations}
        --skip-node-download                 {dim Reuse existing downloads of node.js}
        --skip-serverless                    {dim Don't build serverless platforms or docker images}
        --skip-os-packages                   {dim Don't produce rpm/deb/docker packages}
        --verbose,-v                         {dim Turn on verbose logging}
        --version-qualifier                  {dim Suffix version with a qualifier}
        --with-example-plugins               {dim Pass to include example plugins in the build output}
        --with-test-plugins                  {dim Pass to include test plugins in the build output}
        --tar-zstd                           {dim Create kibana.tar.zst archives instead of tar.gz}
    `) + '\n'
  );
  process.exit(1);
}

buildDistributables(log, buildOptions!).catch((error) => {
  if (!isErrorLogged(error)) {
    log.error('Uncaught error');
    log.error(error);
  }

  process.exit(1);
});
