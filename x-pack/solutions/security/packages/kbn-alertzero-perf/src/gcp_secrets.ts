/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import execa from 'execa';

const SECRET_VERSION_NAME = /^projects\/[^/]+\/secrets\/[^/]+\/versions\/\d+$/;

/**
 * Adds a version to a Secret Manager secret and returns its full resource name,
 * `projects/<number>/secrets/<secret>/versions/<n>`. Runs reference that exact version, so runs
 * sharing a secret never read each other's keys.
 */
export const addSecretVersion = async ({
  secret,
  gcpProject,
  value,
}: {
  secret: string;
  gcpProject: string;
  value: string;
}): Promise<string> => {
  const { stdout } = await execa(
    'gcloud',
    [
      'secrets',
      'versions',
      'add',
      secret,
      `--project=${gcpProject}`,
      '--data-file=-',
      '--format=value(name)',
    ],
    { input: value }
  );
  const name = stdout.trim();
  if (!SECRET_VERSION_NAME.test(name)) {
    throw new Error(`gcloud returned an unexpected secret version name: "${name}"`);
  }
  return name;
};

/** Destroys a secret version for good, so the key it held cannot be read again. */
export const destroySecretVersion = async (versionName: string): Promise<void> => {
  await execa('gcloud', ['secrets', 'versions', 'destroy', versionName, '--quiet']);
};
