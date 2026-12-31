/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { accepts, gqlErrors, ok, page, post, run, sent } from './test_helpers';

describe('Wiz resource, finding and project actions', () => {
  beforeEach(() => {
    post.mockReset();
  });

  describe('getResource', () => {
    it('returns the resource itself', async () => {
      const cloudResourceV2 = { id: 'resource-1', graphEntity: { id: 'entity-1' } };
      post.mockResolvedValueOnce(ok({ cloudResourceV2 }));
      await expect(run('getResource', { resourceId: 'resource-1' })).resolves.toEqual(
        cloudResourceV2
      );
      const { query, variables } = sent();
      expect(variables).toEqual({ id: 'resource-1' });
      expect(query).toContain('graphEntity { id }');
      expect(query).toContain('... on CloudResourceV2VirtualMachine { ipAddresses');
    });
  });

  it('searchResources sends the exact ids and the types as lists', async () => {
    const cloudResourcesV2 = page([{ id: 'resource-1' }]);
    post.mockResolvedValueOnce(ok({ cloudResourcesV2 }));
    await expect(
      run('searchResources', {
        search: 'web',
        providerUniqueId: 'arn:aws:ec2:us-east-1:111111111111:instance/i-1',
        externalId: 'i-1',
        types: ['VIRTUAL_MACHINE'],
        after: 'cursor-2',
      })
    ).resolves.toEqual(cloudResourcesV2);
    expect(sent().variables).toEqual({
      filterBy: {
        search: 'web',
        providerUniqueId: { equals: ['arn:aws:ec2:us-east-1:111111111111:instance/i-1'] },
        externalId: { equals: ['i-1'] },
        type: { equals: ['VIRTUAL_MACHINE'] },
      },
      first: 25,
      after: 'cursor-2',
    });
  });

  it.each(['providerUniqueId', 'externalId'])(
    'searchResources takes a %s of up to 2048 characters',
    (field) => {
      expect(accepts('searchResources', { [field]: 'a'.repeat(2048) })).toBe(true);
      expect(accepts('searchResources', { [field]: 'a'.repeat(2049) })).toBe(false);
    }
  );

  it('listVulnerabilityFindings sends its filters', async () => {
    const vulnerabilityFindings = page([{ id: 'finding-1' }]);
    post.mockResolvedValueOnce(ok({ vulnerabilityFindings }));
    await expect(
      run('listVulnerabilityFindings', {
        severity: ['CRITICAL', 'NONE'],
        status: ['OPEN'],
        resourceId: 'resource-1',
      })
    ).resolves.toEqual(vulnerabilityFindings);
    expect(sent().variables).toEqual({
      filterBy: {
        severity: ['CRITICAL', 'NONE'],
        status: ['OPEN'],
        assetIdV2: { equals: ['resource-1'] },
      },
      first: 25,
    });
  });

  it('listConfigurationFindings sends its filters', async () => {
    const configurationFindings = page([{ id: 'finding-1' }]);
    post.mockResolvedValueOnce(ok({ configurationFindings }));
    await expect(
      run('listConfigurationFindings', {
        severity: ['HIGH'],
        status: ['OPEN'],
        result: ['FAIL'],
        resourceId: 'resource-1',
      })
    ).resolves.toEqual(configurationFindings);
    expect(sent().variables).toEqual({
      filterBy: {
        severity: ['HIGH'],
        status: ['OPEN'],
        result: ['FAIL'],
        resource: { id: ['resource-1'] },
      },
      first: 25,
    });
  });

  describe('runGraphQLQuery', () => {
    const query = 'query P($n: Int) { projects(first: $n) { nodes { id } } }';

    it('sends the document and its variables as given', async () => {
      post.mockResolvedValueOnce(ok({ projects: { nodes: [] } }));
      await expect(run('runGraphQLQuery', { query, variables: { n: 5 } })).resolves.toEqual({
        data: { projects: { nodes: [] } },
      });
      expect(sent()).toMatchObject({ query, variables: { n: 5 } });
    });

    it('returns errors next to data', async () => {
      post.mockResolvedValueOnce(gqlErrors(['no access to one field'], { projects: null }));
      await expect(run('runGraphQLQuery', { query })).resolves.toEqual({
        data: { projects: null },
        errors: [{ message: 'no access to one field' }],
      });
    });

    it('fails when Wiz returns errors and no data', async () => {
      post.mockResolvedValueOnce(gqlErrors(['access denied']));
      await expect(run('runGraphQLQuery', { query })).rejects.toThrow(
        'runGraphQLQuery: access denied'
      );
    });

    it.each([
      ['a mutation', 'mutation { updateIssue(input: {}) { issue { id } } }'],
      ['a subscription', 'subscription { issues { id } }'],
      ['a mutation next to a query', `${query} mutation M { deleteProject { id } }`],
    ])('refuses %s without a request', async (_title, document) => {
      await expect(run('runGraphQLQuery', { query: document })).rejects.toThrow(
        'runGraphQLQuery: only query operations are allowed'
      );
      expect(post).not.toHaveBeenCalled();
    });

    it('takes up to 20,000 characters and 1,000 variables', () => {
      const accepted = (length: number, variables: number) =>
        accepts('runGraphQLQuery', {
          query: 'a'.repeat(length),
          variables: Object.fromEntries(Array.from({ length: variables }, (_, i) => [`v${i}`, i])),
        });
      expect(accepted(20000, 1000)).toBe(true);
      expect(accepted(20001, 1000)).toBe(false);
      expect(accepted(20000, 1001)).toBe(false);
    });

    it('accepts a query that only mentions a mutation in a string', async () => {
      post.mockResolvedValueOnce(ok({ projects: null }));
      await run('runGraphQLQuery', {
        query: '{ projects(filterBy: { search: "mutation" }) { nodes { id } } }',
      });
      expect(post).toHaveBeenCalledTimes(1);
    });
  });

  it('rescanResource requests a scan of one machine or disk', async () => {
    post.mockResolvedValueOnce(ok({ requestConnectorEntityScan: { systemActivityId: 'a-1' } }));
    await expect(
      run('rescanResource', { resourceId: 'entity-1', type: 'VIRTUAL_MACHINE' })
    ).resolves.toEqual({ systemActivityId: 'a-1' });
    const { query, variables } = sent();
    expect(query).toContain('requestConnectorEntityScan(input: $input) { systemActivityId }');
    expect(variables).toEqual({ input: { id: 'entity-1', type: 'VIRTUAL_MACHINE' } });
    expect(accepts('rescanResource', { resourceId: 'entity-1', type: 'BUCKET' })).toBe(false);
  });

  it('copyResourceToForensics sends only the resource id', async () => {
    post.mockResolvedValueOnce(
      ok({ copyResourceForensicsToExternalAccount: { systemActivityGroupId: 'g-1' } })
    );
    await expect(run('copyResourceToForensics', { resourceId: 'resource-1' })).resolves.toEqual({
      systemActivityGroupId: 'g-1',
    });
    const { query, variables } = sent();
    expect(query).toContain('copyResourceForensicsToExternalAccount(input: $input)');
    expect(variables).toEqual({ input: { id: 'resource-1' } });
    expect(
      accepts('copyResourceToForensics', { resourceId: 'resource-1', accountId: 'account-1' })
    ).toBe(false);
  });

  describe('getProjectTeam', () => {
    it('returns the owners and security champions', async () => {
      const project = { id: 'project-1', projectOwners: [], securityChampions: [] };
      post.mockResolvedValueOnce(ok({ project }));
      await expect(run('getProjectTeam', { projectId: 'project-1' })).resolves.toEqual({ project });
      const { query, variables } = sent();
      expect(variables).toEqual({ id: 'project-1' });
      expect(query).toContain('projectOwners { id name email }');
    });
  });
});
