/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { assertStackAllowed, authHeader, isLocalUrl } from './stack';

const local = { esUrl: 'http://localhost:9200', kibanaUrl: 'http://127.0.0.1:5601' };
const hosted = {
  esUrl: 'https://deploy.es.us-east-1.aws.elastic.cloud',
  kibanaUrl: 'https://deploy.kb.us-east-1.aws.elastic.cloud',
};
const none = { allowRemote: false, allowRemoteReset: false, reset: false };

describe('authHeader', () => {
  const basic = { ...local, user: 'elastic', password: 'changeme' };

  it('sends basic credentials when there is no API key', () => {
    expect(authHeader(basic)).toBe(`Basic ${Buffer.from('elastic:changeme').toString('base64')}`);
  });

  it('prefers an API key over the password, so a hosted deployment is not asked for a user', () => {
    expect(authHeader({ ...basic, apiKey: 'abc123' })).toBe('ApiKey abc123');
  });

  it('accepts a key that already starts with the scheme, as the generator does', () => {
    expect(authHeader({ ...basic, apiKey: ' ApiKey abc123 ' })).toBe('ApiKey abc123');
  });
});

describe('isLocalUrl', () => {
  it('treats loopback addresses as local and a hosted address as remote', () => {
    expect([
      isLocalUrl('http://localhost:9200'),
      isLocalUrl('http://127.0.0.1:5601'),
      isLocalUrl('http://[::1]:9200'),
      isLocalUrl(hosted.esUrl),
    ]).toEqual([true, true, true, false]);
  });

  it('is not fooled by a hosted name that starts with localhost', () => {
    expect(isLocalUrl('https://localhost.example.com:9243')).toBe(false);
  });
});

describe('assertStackAllowed', () => {
  it('lets a local stack through, with or without a reset', () => {
    expect(() => assertStackAllowed(local, none)).not.toThrow();
    expect(() => assertStackAllowed(local, { ...none, reset: true })).not.toThrow();
  });

  it('refuses a hosted stack unless the caller said it is intended', () => {
    expect(() => assertStackAllowed(hosted, none)).toThrow('needs --allow-remote');
    expect(() => assertStackAllowed(hosted, { ...none, allowRemote: true })).not.toThrow();
  });

  it('refuses a stack where only one of the two addresses is remote', () => {
    expect(() => assertStackAllowed({ ...local, kibanaUrl: hosted.kibanaUrl }, none)).toThrow(
      hosted.kibanaUrl
    );
  });

  it('keeps the reset behind its own flag on a hosted stack, since it deletes whole data streams', () => {
    const access = { ...none, allowRemote: true, reset: true };
    expect(() => assertStackAllowed(hosted, access)).toThrow('--allow-remote-reset');
    expect(() => assertStackAllowed(hosted, { ...access, allowRemoteReset: true })).not.toThrow();
  });
});
