/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseGcsUri, readGcsObject } from './read_gcs_object';

describe('readGcsObject', () => {
  const { GCS_CREDENTIALS: original } = process.env;
  afterEach(() => {
    if (original === undefined) delete process.env.GCS_CREDENTIALS;
    else process.env.GCS_CREDENTIALS = original;
  });

  it('splits a gs:// URI into bucket and object', () => {
    expect(parseGcsUri('gs://nightshift-datasets/orca-bench/rubrics/v1/rubrics.json')).toEqual({
      bucket: 'nightshift-datasets',
      object: 'orca-bench/rubrics/v1/rubrics.json',
    });
    expect(() => parseGcsUri('gs://bucket-only')).toThrow('Expected a gs://<bucket>/<object>');
    expect(() => parseGcsUri('https://storage.googleapis.com/b/o')).toThrow('Expected a gs://');
  });

  it('names the missing credential instead of calling GCS', async () => {
    delete process.env.GCS_CREDENTIALS;
    await expect(readGcsObject('gs://bucket/object.json')).rejects.toThrow(
      'Reading gs://bucket/object.json needs GCS_CREDENTIALS'
    );
  });
});
