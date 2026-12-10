/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { OwnershipClient } from '../ownership/ownership_client';
import {
  findServiceOwners,
  suggestOwnersFromGithub,
  ownerObservations,
  parseCatalogOwner,
  parseOwnersYaml,
  repoMatchRank,
  suggestContactsForInvolvedTeams,
} from './find_service_owner';
import type { CallGithubTool } from './import_github';

const repoRows = (names: string[]) => [
  {
    type: 'text',
    text: JSON.stringify({
      items: names.map((name) => ({
        full_name: `elastic/${name}`,
        html_url: `https://github.com/elastic/${name}`,
      })),
    }),
  },
];

const file = (repo: string, path: string, text: string) => [
  {
    resource: {
      text,
      uri: `repo://elastic/${repo}/sha/abcdef1234567/contents/${path}`,
    },
  },
];

/** A GitHub with these repositories (name -> files). */
const fakeGithub = (repos: Record<string, Record<string, string>>) => {
  const calls: string[] = [];
  const callTool: CallGithubTool = async (name, args) => {
    calls.push(name);
    if (name === 'search_repositories') {
      const word = String(args.query).split(' ')[0];
      return { status: 'ok', data: repoRows(Object.keys(repos).filter((r) => r.includes(word))) };
    }
    const content = repos[String(args.repo)]?.[String(args.path)];
    return content === undefined
      ? { status: 'error', message: 'Not Found' }
      : { status: 'ok', data: file(String(args.repo), String(args.path), content) };
  };
  return { callTool, calls };
};

describe('repoMatchRank', () => {
  it('prefers the exact name, then a suffix, then a containing name', () => {
    expect(repoMatchRank('shipping', 'shipping')).toBe(0);
    expect(repoMatchRank('shipping', 'ai-sre-astroshop-shipping')).toBe(1);
    expect(repoMatchRank('shipping', 'shipping-tools-extra')).toBe(2);
    expect(repoMatchRank('shipping', 'shipment')).toBeUndefined();
  });
});

describe('owner files', () => {
  it('reads OWNERS.yaml and catalog-info.yaml', () => {
    expect(parseOwnersYaml('owner: "@elastic/fulfillment"\n')).toBe('fulfillment');
    expect(parseOwnersYaml('owners:\n  - payments\n')).toBe('payments');
    expect(
      parseCatalogOwner('kind: Component\nspec:\n  type: service\n  owner: group:default/sre\n')
    ).toBe('sre');
    expect(parseOwnersYaml('owner: someone@elastic.co')).toBeUndefined();
    expect(parseOwnersYaml('team: Fulfillment\ngithub_team: ai-sre-fulfillment\n')).toBe(
      'Fulfillment'
    );
  });
});

describe('findServiceOwners', () => {
  it('finds a repository that ends with the service name and reads CODEOWNERS', async () => {
    const { callTool } = fakeGithub({
      'ai-sre-astroshop-shipping': { CODEOWNERS: '* @elastic/fulfillment\n' },
      'other-thing': {},
    });
    const found = await findServiceOwners(['shipping'], {
      callTool,
      teamName: (slug) => (slug === 'fulfillment' ? 'Fulfillment' : undefined),
    });
    expect(found).toEqual([
      expect.objectContaining({
        service: 'shipping',
        owner: 'Fulfillment',
        repoUrl: 'https://github.com/elastic/ai-sre-astroshop-shipping',
        file: 'CODEOWNERS',
      }),
    ]);
    const [observation] = ownerObservations(found, { connectorId: 'gh' });
    expect(observation).toEqual(
      expect.objectContaining({
        entity: 'service',
        name: 'shipping',
        field: 'owner',
        value: 'Fulfillment',
        evidence_source: 'github',
        connector_id: 'gh',
      })
    );
    expect(observation.evidence).toContain('ai-sre-astroshop-shipping');
  });

  it('prefers OWNERS.yaml over CODEOWNERS and skips services with nothing found', async () => {
    const { callTool } = fakeGithub({
      cart: { 'OWNERS.yaml': 'team: checkout\n', CODEOWNERS: '* @elastic/other\n' },
    });
    const found = await findServiceOwners(['cart', 'ghost'], { callTool });
    expect(found.map(({ service, owner, file: path }) => [service, owner, path])).toEqual([
      ['cart', 'checkout', 'OWNERS.yaml'],
    ]);
  });

  it('reads the team name, slack channel and email from OWNERS.yaml', async () => {
    const { callTool } = fakeGithub({
      'ai-sre-astroshop-shipping': {
        'OWNERS.yaml':
          'team: Fulfillment\ngithub_team: ai-sre-astroshop-fulfillment\nslack: "#astroshop-fulfillment"\nemail: f@example.com\n',
      },
    });
    const found = await findServiceOwners(['shipping'], { callTool });
    expect(found[0]).toMatchObject({
      owner: 'Fulfillment',
      slug: 'ai-sre-astroshop-fulfillment',
      slack: '#astroshop-fulfillment',
    });
    const observations = ownerObservations(found);
    expect(observations.map(({ entity, field, value }) => [entity, field, value])).toEqual([
      ['service', 'owner', 'Fulfillment'],
      ['team', 'slack_channel', '#astroshop-fulfillment'],
      ['team', 'email', 'f@example.com'],
    ]);
    expect(observations[0]).toMatchObject({
      aliases: ['ai-sre-astroshop-fulfillment'],
      url: expect.stringContaining('OWNERS.yaml'),
    });
  });

  it('stops looking up a service when GitHub is still rate limiting', async () => {
    const calls: string[] = [];
    const callTool: CallGithubTool = async (name) => {
      calls.push(name);
      return { status: 'error', message: 'too many requests' };
    };
    expect(await findServiceOwners(['shipping'], { callTool })).toEqual([]);
    expect(calls).toEqual(['search_repositories']);
  });

  it('is bounded by the cap and reports progress', async () => {
    const { callTool, calls } = fakeGithub({});
    const progress: number[] = [];
    await findServiceOwners(
      ['a', 'b', 'c'],
      { callTool },
      {
        maxServices: 2,
        onProgress: (done) => progress.push(done),
      }
    );
    expect(calls.filter((name) => name === 'search_repositories')).toHaveLength(2);
    expect(progress.sort()).toEqual([1, 2]);
  });
});

describe('suggestOwnersFromGithub', () => {
  const logger = { warn: jest.fn() } as unknown as Logger;
  const request = {} as KibanaRequest;

  it('looks up only owner-less services and writes suggestions', async () => {
    const observeMany = jest.fn(async () => ({}));
    const ownership = {
      listTeams: async () => [
        {
          slug: 'platform',
          name: 'Platform',
          aliases: [],
          status: 'accepted',
          services: [{ name: 'cart', status: 'accepted' }],
        },
      ],
      listServices: async () => [
        { name: 'cart', status: 'accepted' },
        { name: 'shipping', status: 'suggested' },
        { name: 'old', status: 'dismissed' },
      ],
      observeMany,
    } as unknown as OwnershipClient;
    const { callTool } = fakeGithub({
      'astro-shipping': { CODEOWNERS: '* @elastic/fulfillment\n' },
    });
    const result = await suggestOwnersFromGithub({
      ownership,
      request,
      github: { callTool },
      logger,
    });
    expect(result).toEqual(expect.objectContaining({ looked_up: 1, found: 1 }));
    expect(observeMany).toHaveBeenCalledWith(request, [
      expect.objectContaining({ name: 'shipping', field: 'owner', value: 'fulfillment' }),
    ]);
  });
});

describe('suggestContactsForInvolvedTeams', () => {
  const logger = { warn: jest.fn() } as unknown as Logger;
  const request = {} as KibanaRequest;
  const owners = `owner: fulfillment
slack: "#fulfillment"
email: fulfillment@example.com
`;

  it('suggests the contacts of a team that owns a service the investigation touches', async () => {
    const observeMany = jest.fn().mockResolvedValue([]);
    const ownership = {
      listTeams: jest.fn().mockResolvedValue([
        {
          slug: 'fulfillment',
          name: 'Fulfillment',
          status: 'accepted',
          aliases: [],
          history: [],
          services: [{ name: 'shipping', status: 'accepted' }],
        },
      ]),
      observeMany,
    } as unknown as OwnershipClient;
    const github = fakeGithub({ shipping: { 'OWNERS.yaml': owners } });

    const result = await suggestContactsForInvolvedTeams({
      ownership,
      request,
      github: { callTool: github.callTool },
      services: ['shipping'],
      logger,
    });

    expect(result).toEqual({ looked_up: 1, suggested: 2 });
    const written = observeMany.mock.calls[0][1];
    expect(written.map((o: { field: string }) => o.field).sort()).toEqual([
      'email',
      'slack_channel',
    ]);
    expect(
      written.every((o: { entity: string; url: string }) => o.entity === 'team' && o.url)
    ).toBe(true);
  });

  it('leaves a team that has both contacts alone, and looks nothing up', async () => {
    const ownership = {
      listTeams: jest.fn().mockResolvedValue([
        {
          slug: 'fulfillment',
          name: 'Fulfillment',
          status: 'accepted',
          slack_channel: '#f',
          email: 'f@example.com',
          aliases: [],
          history: [],
          services: [{ name: 'shipping', status: 'accepted' }],
        },
      ]),
      observeMany: jest.fn(),
    } as unknown as OwnershipClient;
    const github = fakeGithub({ shipping: { 'OWNERS.yaml': owners } });

    const result = await suggestContactsForInvolvedTeams({
      ownership,
      request,
      github: { callTool: github.callTool },
      services: ['shipping'],
      logger,
    });

    expect(result).toEqual({ looked_up: 0, suggested: 0 });
    expect(github.calls).toEqual([]);
  });
});
