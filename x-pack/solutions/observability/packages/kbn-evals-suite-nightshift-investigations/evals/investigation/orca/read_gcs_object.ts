/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { JWT } from 'google-auth-library';
import { z, lazySchema } from '@kbn/zod/v4';

/** Reads one object's contents as text, given its `gs://bucket/path` URI. */
export type ReadGcsObject = (uri: string) => Promise<string>;

const GCS_READ_SCOPE = 'https://www.googleapis.com/auth/devstorage.read_only';

const serviceAccountSchema = lazySchema(() =>
  z.object({ client_email: z.string().min(1), private_key: z.string().min(1) })
);

/** Splits `gs://bucket/path/to/object` into its bucket and object name. */
export const parseGcsUri = (uri: string): { bucket: string; object: string } => {
  const match = /^gs:\/\/([^/]+)\/(.+)$/.exec(uri);
  if (!match) throw new Error(`Expected a gs://<bucket>/<object> URI, got ${uri}`);
  const [, bucket, object] = match;
  return { bucket, object };
};

/**
 * Reads a GCS object with the evals service account in `GCS_CREDENTIALS`, the
 * `gcsDatasetAccessCredentials` that CI and the `dev-vault` profile export for snapshot restores.
 */
export const readGcsObject: ReadGcsObject = async (uri) => {
  const { bucket, object } = parseGcsUri(uri);
  const { GCS_CREDENTIALS: serialized } = process.env;
  if (!serialized) {
    throw new Error(
      `Reading ${uri} needs GCS_CREDENTIALS: run with the dev-vault profile, or set it to the evals config's gcsDatasetAccessCredentials`
    );
  }
  const { client_email: email, private_key: key } = serviceAccountSchema.parse(
    JSON.parse(serialized)
  );
  const { token } = await new JWT({ email, key, scopes: GCS_READ_SCOPE }).getAccessToken();
  const response = await fetch(
    `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(
      bucket
    )}/o/${encodeURIComponent(object)}?alt=media`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!response.ok) {
    throw new Error(`Reading ${uri} failed with ${response.status}: ${await response.text()}`);
  }
  return response.text();
};
