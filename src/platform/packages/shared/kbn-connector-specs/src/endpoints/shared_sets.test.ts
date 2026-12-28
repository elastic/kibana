/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { endpointsFileSchema } from './endpoints_file';
import { expandServers, sandboxFromEndpoints, serverUrl } from './resolve_endpoints';
import { SHARED_SETS, sharedServerUrl } from './shared_sets';

const parse = (file: unknown) => endpointsFileSchema.safeParse(file);
const messagesOf = (file: unknown): string[] => {
  const result = parse(file);
  return result.success ? [] : result.error.issues.map(({ message }) => message);
};

describe('shared sets', () => {
  it.each(Object.keys(SHARED_SETS))('%s is a valid endpoints file on its own', (name) => {
    expect(messagesOf(SHARED_SETS[name])).toEqual([]);
  });

  it('gives the URLs auth types use', () => {
    expect(sharedServerUrl('google_oauth', 'token')).toBe('https://oauth2.googleapis.com/token');
    expect(sharedServerUrl('microsoft_login', 'token')).toBe(
      'https://login.microsoftonline.com/{tenantId}/oauth2/v2.0/token'
    );
    expect(() => sharedServerUrl('google_oauth', 'nope')).toThrow('No server "nope"');
  });
});

describe('include', () => {
  it('merges the servers and variables of the sets ahead of the file’s own', () => {
    const result = parse({
      include: ['microsoft_login', 'microsoft_graph'],
      servers: [{ id: 'own', url: 'https://api.vendor.com', purpose: 'api' }],
    });
    if (!result.success) throw new Error(result.error.message);
    expect(result.data.servers.map(({ id }) => id)).toEqual(['token', 'authorize', 'graph', 'own']);
    expect(result.data.variables).toEqual({ tenantId: { label: 'Tenant ID' } });
    expect(serverUrl(result.data, 'graph')).toBe('https://graph.microsoft.com');
  });

  it('lets two sets declare the same variable the same way', () => {
    expect(
      messagesOf({ include: ['microsoft_login', 'microsoft_sovereign'], servers: [] })
    ).toEqual([]);
  });

  it('lets a combination use an included server', () => {
    expect(
      messagesOf({
        include: ['microsoft_graph', 'microsoft_sovereign'],
        servers: [],
        combinations: {
          field: 'cloud',
          label: 'Cloud',
          default: 'commercial',
          options: {
            commercial: { servers: ['graph'], values: {} },
            gcchigh: { servers: ['graphUs'], values: {} },
          },
        },
      })
    ).toEqual([]);
  });

  it('adds the api hosts of the sets to the sandbox hosts, and leaves the tenant ones out', () => {
    const result = parse({ include: ['microsoft_login', 'microsoft_graph'], servers: [] });
    if (!result.success) throw new Error(result.error.message);
    expect(sandboxFromEndpoints(result.data)).toEqual({ hosts: ['graph.microsoft.com'] });
    expect(expandServers(result.data).map(({ server }) => server.id)).toEqual(['graph']);
  });

  it('takes the source of an included set, unless the file has its own or names its options', () => {
    const inherited = parse({ include: ['microsoft_login', 'microsoft_graph'], servers: [] });
    if (!inherited.success) throw new Error(inherited.error.message);
    expect(inherited.data.source).toEqual(SHARED_SETS.microsoft_graph.source);

    const own = { url: 'https://vendor.example.com/spec.json', extractor: 'openapi-servers' };
    const overridden = parse({ include: ['microsoft_graph'], servers: [], source: own });
    if (!overridden.success) throw new Error(overridden.error.message);
    expect(overridden.data.source).toEqual(own);

    const named = parse({
      include: ['microsoft_graph', 'microsoft_sovereign'],
      servers: [],
      combinations: {
        field: 'cloud',
        label: 'Cloud',
        default: 'commercial',
        options: {
          commercial: { servers: ['graph'], values: {} },
          gcchigh: { servers: ['graphUs'], values: {} },
        },
      },
    });
    if (!named.success) throw new Error(named.error.message);
    expect(named.data.source).toBeUndefined();

    const none = parse({ include: ['microsoft_login'], servers: [] });
    if (!none.success) throw new Error(none.error.message);
    expect(none.data.source).toBeUndefined();
  });

  it.each([
    ['an unknown set', { include: ['nope'], servers: [] }, 'No shared set named "nope".'],
    [
      'a server id the file repeats',
      {
        include: ['microsoft_graph'],
        servers: [{ id: 'graph', url: 'https://other.vendor.com', purpose: 'api' }],
      },
      'The id "graph" is used more than once.',
    ],
    [
      'a variable declared differently',
      {
        include: ['microsoft_login'],
        variables: { tenantId: { label: 'Directory' } },
        servers: [],
      },
      '{tenantId} is declared differently in the file and in a shared set.',
    ],
  ])('rejects %s', (_, file, message) => {
    expect(messagesOf(file)).toContain(message);
  });
});
