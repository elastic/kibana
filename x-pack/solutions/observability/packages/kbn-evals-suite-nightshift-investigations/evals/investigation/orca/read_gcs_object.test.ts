/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { JWT } from 'google-auth-library';
import { parseGcsUri, readGcsObject } from './read_gcs_object';

jest.mock('google-auth-library', () => ({ JWT: jest.fn() }));

const serviceAccount = { client_email: 'evals@project.iam', private_key: 'secret-key-material' };

describe('readGcsObject', () => {
  const { GCS_CREDENTIALS: original } = process.env;
  const getAccessToken = jest.fn();
  const fetchMock = jest.fn();

  beforeEach(() => {
    jest.mocked(JWT).mockImplementation(() => ({ getAccessToken }) as unknown as JWT);
    getAccessToken.mockResolvedValue({ token: 'access-token' });
    global.fetch = fetchMock;
    process.env.GCS_CREDENTIALS = JSON.stringify(serviceAccount);
  });

  afterEach(() => {
    jest.resetAllMocks();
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

  it('downloads the object with a read-only token from the service account', async () => {
    fetchMock.mockResolvedValue(new Response('{"a":1}', { status: 200 }));
    await expect(readGcsObject('gs://bucket/dir/rubrics.json')).resolves.toBe('{"a":1}');
    expect(JWT).toHaveBeenCalledWith({
      email: serviceAccount.client_email,
      key: serviceAccount.private_key,
      scopes: 'https://www.googleapis.com/auth/devstorage.read_only',
    });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://storage.googleapis.com/storage/v1/b/bucket/o/dir%2Frubrics.json?alt=media',
      { headers: { Authorization: 'Bearer access-token' } }
    );
  });

  it('reports a failed download with its status', async () => {
    fetchMock.mockResolvedValue(new Response('Forbidden', { status: 403 }));
    await expect(readGcsObject('gs://bucket/object.json')).rejects.toThrow(
      'Reading gs://bucket/object.json failed with 403: Forbidden'
    );
  });

  it('names the missing credential instead of calling GCS', async () => {
    delete process.env.GCS_CREDENTIALS;
    await expect(readGcsObject('gs://bucket/object.json')).rejects.toThrow(
      'Reading gs://bucket/object.json needs GCS_CREDENTIALS'
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a malformed credential without quoting it', async () => {
    for (const malformed of ['{"private_key": "secret-key-material', '{"client_email": "x"}']) {
      process.env.GCS_CREDENTIALS = malformed;
      const error = await readGcsObject('gs://bucket/object.json').catch((caught) => caught);
      expect(error.message).toBe('GCS_CREDENTIALS is not a service-account key JSON');
      expect(error.message).not.toContain('secret');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
