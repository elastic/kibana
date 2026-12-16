/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { TemplateContext } from '../template_context';
import { dockerfileTemplate } from './dockerfile.template';

const context: TemplateContext = {
  artifactPrefix: 'kibana-9.7.0-SNAPSHOT',
  artifactTarball: 'kibana-9.7.0-SNAPSHOT-linux-x86_64.tar.gz',
  branch: 'main',
  imageFlavor: '-wolfi',
  version: '9.7.0-SNAPSHOT',
  license: 'Elastic License',
  artifactsDir: '/kibana/target',
  dockerPush: false,
  dockerTag: null,
  dockerTagQualifier: null,
  dockerCrossCompile: false,
  imageTag: 'docker.elastic.co/kibana/kibana',
  dockerBuildDir: '/kibana/build/kibana-docker/default-wolfi',
  dockerTargetFilename: '/kibana/target/kibana-wolfi-9.7.0-SNAPSHOT-docker-image-amd64.tar.gz',
  dockerBuildDate: '2026-12-14T00:00:00.000Z',
  publicArtifactSubdomain: 'snapshots-no-kpi',
  baseImage: 'wolfi',
  baseImageName: 'docker.elastic.co/wolfi/chainguard-base:latest',
  revision: 'abc123',
  architecture: 'x64',
  tarExt: 'tar.gz',
};

describe('dockerfileTemplate', () => {
  it.each([
    ['wolfi', 'apk --no-cache upgrade && apk --no-cache add bash'],
    ['ubi', 'microdnf upgrade --setopt=tsflags=nodocs -y && \\\n    microdnf install'],
  ] as const)('upgrades %s base packages only when requested', (baseImage, upgradeCommand) => {
    const render = (upgradeBasePackages: boolean) =>
      dockerfileTemplate.generator({ ...context, baseImage, upgradeBasePackages });

    expect(render(true)).toContain(upgradeCommand);
    expect(render(false)).not.toMatch(/apk --no-cache upgrade|microdnf upgrade/);
  });
});
