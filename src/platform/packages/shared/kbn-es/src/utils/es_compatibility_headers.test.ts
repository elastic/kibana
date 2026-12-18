/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Client } from '@elastic/elasticsearch';
import { getEsCompatibilityHeaders, withEsCompatibilityHeaders } from './es_compatibility_headers';

const createClient = (number: string, buildFlavor: string = 'default') => {
  const child = jest.fn().mockReturnValue({ isChild: true });
  const info = jest.fn().mockResolvedValue({ version: { number, build_flavor: buildFlavor } });
  return { client: { info, child } as unknown as Client, child };
};

describe('getEsCompatibilityHeaders', () => {
  it('asks for the node major when the node is one major behind the client', () => {
    const mediaType = 'application/vnd.elasticsearch+json; compatible-with=8';
    expect(getEsCompatibilityHeaders('8.19.26', '9.5.1')).toEqual({
      accept: mediaType,
      'content-type': mediaType,
    });
  });

  it('returns nothing when the node has the same major as the client', () => {
    expect(getEsCompatibilityHeaders('9.7.0-SNAPSHOT', '9.5.1')).toBeUndefined();
  });

  it('returns nothing when the node is ahead of the client', () => {
    expect(getEsCompatibilityHeaders('10.0.0', '9.5.1')).toBeUndefined();
  });

  it('returns nothing for a version it cannot read', () => {
    expect(getEsCompatibilityHeaders('unknown', '9.5.1')).toBeUndefined();
  });
});

describe('withEsCompatibilityHeaders', () => {
  it('returns a child client with the headers for an older node', async () => {
    const { client, child } = createClient('8.19.26');
    const compatibleClient = await withEsCompatibilityHeaders(client);

    expect(compatibleClient).toEqual({ isChild: true });
    expect(child).toHaveBeenCalledWith({ headers: getEsCompatibilityHeaders('8.19.26') });
  });

  it('returns the same client for a node of the current major', async () => {
    const { client, child } = createClient('99.0.0');

    expect(await withEsCompatibilityHeaders(client)).toBe(client);
    expect(child).not.toHaveBeenCalled();
  });

  it('returns the same client for serverless', async () => {
    const { client, child } = createClient('8.11.0', 'serverless');

    expect(await withEsCompatibilityHeaders(client)).toBe(client);
    expect(child).not.toHaveBeenCalled();
  });
});
