/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Fs from 'fs';
import Path from 'path';
import { createFailError } from '@kbn/dev-cli-errors';
import { IMAGE_TAG_SHA_LENGTH, INGEST_COLLECTOR_IMAGE } from '../../config/constants';
import type { DevSettings } from '../../config/settings';
import { exec, tryExec } from '../shell/exec';

export interface CollectorImage {
  /** Full image reference, `repository:tag`. */
  readonly reference: string;
  readonly tag: string;
  /** The hosted-otel-collector commit the image was built from. */
  readonly commit: string;
}

const GIT_TAG_PATTERN = /^git-([0-9a-f]{7,40})$/;

/**
 * Picks the hosted-otel-collector image to run: an explicit tag, or the one CI published for
 * the checkout's HEAD. The commit matters as much as the tag, because the ingest chart is
 * rendered from that same commit so the configuration always matches the binary.
 */
export const resolveCollectorImage = async (settings: DevSettings): Promise<CollectorImage> => {
  const repo = settings.repos.collector;
  if (!Fs.existsSync(Path.join(repo, '.git'))) {
    throw createFailError(
      `${repo} is not a git checkout. Clone hosted-otel-collector next to Kibana, or pass --collector-repo.`
    );
  }

  const tag =
    settings.collectorImageTag ??
    `git-${(
      await exec('git', ['rev-parse', `--short=${IMAGE_TAG_SHA_LENGTH}`, 'HEAD'], { cwd: repo })
    ).trim()}`;

  const match = GIT_TAG_PATTERN.exec(tag);
  if (!match) {
    throw createFailError(
      `Collector image tag "${tag}" is not of the form git-<commit>, so no chart can be matched to it.`
    );
  }

  const commit = match[1];
  const { exitCode } = await tryExec('git', ['cat-file', '-e', `${commit}^{commit}`], {
    cwd: repo,
  });
  if (exitCode !== 0) {
    throw createFailError(`Commit ${commit} is not in ${repo}. Run \`git fetch\` there.`);
  }

  return { reference: `${INGEST_COLLECTOR_IMAGE}:${tag}`, tag, commit };
};
