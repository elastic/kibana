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

const BASE_IMAGE = 'docker.elastic.co/wolfi/chainguard-base:latest';

const context: TemplateContext = {
  artifactPrefix: 'kibana-serverless-9.7.0',
  artifactTarball: 'kibana-serverless-9.7.0-linux-aarch64.tar.gz',
  branch: 'main',
  imageFlavor: '-serverless',
  version: '9.7.0',
  license: 'Elastic License',
  artifactsDir: '/kibana/target',
  dockerPush: false,
  dockerTag: null,
  dockerTagQualifier: null,
  dockerCrossCompile: false,
  imageTag: 'docker.elastic.co/kibana-ci/kibana',
  dockerBuildDir: '/kibana/build/kibana-docker/default-serverless',
  dockerTargetFilename: '/kibana/target/kibana-serverless-9.7.0-docker-image-arm64.tar.gz',
  dockerBuildDate: '2026-12-16T00:00:00.000Z',
  publicArtifactSubdomain: 'artifacts',
  baseImage: 'wolfi',
  baseImageName: BASE_IMAGE,
  serverless: true,
  revision: 'abc123',
  architecture: 'aarch64',
  tarExt: 'tar.gz',
};

describe('dockerfileTemplate', () => {
  describe('when cross compiling', () => {
    const dockerfile = dockerfileTemplate.generator({ ...context, dockerCrossCompile: true });

    it('runs the builder stage on the build platform', () => {
      expect(dockerfile).toContain(`FROM --platform=$BUILDPLATFORM ${BASE_IMAGE} AS builder`);
    });

    it('builds the final stage for the target platform', () => {
      expect(dockerfile).toMatch(new RegExp(`^FROM ${BASE_IMAGE}$`, 'm'));
    });

    it('picks the tini binary from the target architecture', () => {
      expect(dockerfile).toContain('ARG TARGETARCH');
      expect(dockerfile).toMatch(/arch="\$\{TARGETARCH\}"; \\$/m);
      expect(dockerfile).not.toContain('apk --print-arch');
    });

    it.each(['ubi', 'wolfi'] as const)(
      'does not ask the %s builder image for its architecture',
      (baseImage) => {
        const rendered = dockerfileTemplate.generator({
          ...context,
          baseImage,
          dockerCrossCompile: true,
        });

        expect(rendered).not.toContain('apk --print-arch');
        expect(rendered).not.toContain('rpm --query');
      }
    );
  });

  describe('when not cross compiling', () => {
    const dockerfile = dockerfileTemplate.generator(context);

    it('does not pin the builder stage to a platform', () => {
      expect(dockerfile).toContain(`FROM ${BASE_IMAGE} AS builder`);
      expect(dockerfile).not.toContain('BUILDPLATFORM');
      expect(dockerfile).not.toContain('TARGETARCH');
    });

    it('picks the tini binary from the architecture of the builder image', () => {
      expect(dockerfile).toContain('arch="$(apk --print-arch)"; \\');
    });
  });

  it('accepts both the image and the Docker names of each architecture', () => {
    const dockerfile = dockerfileTemplate.generator(context);

    expect(dockerfile).toContain('aarch64|arm64) \\');
    expect(dockerfile).toContain('x86_64|amd64) \\');
  });
});
