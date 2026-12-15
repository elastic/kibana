/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Cato } from './cato';
import { decodeContainerFile } from './container_actions';
import {
  ACCOUNT_ID,
  gqlError,
  ok,
  post,
  resetMocksAroundEachTest,
  run,
  sent,
} from './test_helpers';

const container = { id: '1205', name: 'soar-test-ips', size: 3 };
const base64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');

describe('Cato Networks block list actions', () => {
  resetMocksAroundEachTest();

  describe('addDestination', () => {
    it('adds a domain to an FQDN container by ID', async () => {
      post.mockResolvedValueOnce(ok({ container: { fqdn: { addValues: { container } } } }));
      await expect(
        run('addDestination', {
          container: '1205',
          containerType: 'FQDN',
          value: 'bad.example.com',
        })
      ).resolves.toEqual({ container, containerType: 'FQDN', value: 'bad.example.com' });
      expect(sent(0).query).toContain('$input: FqdnContainerAddValuesInput!');
      expect(sent(0).query).toContain('fqdn { addValues(input: $input)');
      expect(sent(0).variables).toEqual({
        accountId: ACCOUNT_ID,
        input: { ref: { by: 'ID', input: '1205' }, values: ['bad.example.com'] },
      });
    });

    it.each([
      ['one address as a from == to range', '192.0.2.10', { from: '192.0.2.10', to: '192.0.2.10' }],
      ['a range', '192.0.2.10-192.0.2.20', { from: '192.0.2.10', to: '192.0.2.20' }],
    ])('sends %s to an IP range container by name', async (_title, value, range) => {
      post.mockResolvedValueOnce(
        ok({ container: { ipAddressRange: { addValues: { container } } } })
      );
      await run('addDestination', {
        containerBy: 'NAME',
        container: 'soar-test-ips',
        containerType: 'IP_RANGE',
        value,
      });
      expect(sent(0).query).toContain('$input: IpAddressRangeContainerAddValuesInput!');
      expect(sent(0).variables.input).toEqual({
        ref: { by: 'NAME', input: 'soar-test-ips' },
        values: [range],
      });
    });

    it.each([
      ['CIDR', 'IP_RANGE', '192.0.2.0/24', 'CIDR notation is not accepted'],
      [
        'a reversed range',
        'IP_RANGE',
        '192.0.2.20-192.0.2.10',
        'must not be greater than the last',
      ],
      ['IPv6', 'IP_RANGE', '2001:db8::1', 'give one IPv4 address'],
      ['a URL for a domain container', 'FQDN', 'https://bad.example.com/x', 'exact host name'],
    ])('refuses %s before any request', (_title, containerType, value, message) => {
      const result = Cato.actions.addDestination.input.safeParse({
        container: '1205',
        containerType,
        value,
      });
      expect(result.success).toBe(false);
      expect(JSON.stringify(result.error?.issues)).toContain(message);
      expect(post).not.toHaveBeenCalled();
    });

    it('sends the add again on a repeat call and returns the unchanged size Cato reports', async () => {
      const reply = ok({ container: { fqdn: { addValues: { container } } } });
      post.mockResolvedValueOnce(reply).mockResolvedValueOnce(reply);
      const input = { container: '1205', containerType: 'FQDN', value: 'bad.example.com' };
      const first = await run('addDestination', input);
      await expect(run('addDestination', input)).resolves.toEqual(first);
      expect(post).toHaveBeenCalledTimes(2);
      expect(sent(1).variables).toEqual(sent(0).variables);
    });
  });

  describe('removeDestination', () => {
    it('returns the vendor answer as is when the value is not in the container', async () => {
      post.mockResolvedValueOnce(
        ok({ container: { fqdn: { removeValues: { container: { ...container, size: 3 } } } } })
      );
      await expect(
        run('removeDestination', {
          container: '1205',
          containerType: 'FQDN',
          value: 'x.example.com',
        })
      ).resolves.toEqual({
        container: { ...container, size: 3 },
        containerType: 'FQDN',
        value: 'x.example.com',
      });
      expect(sent(0).query).toContain('fqdn { removeValues(input: $input)');
      expect(sent(0).variables.input).toEqual({
        ref: { by: 'ID', input: '1205' },
        values: ['x.example.com'],
      });
    });

    it('surfaces the Cato error when Cato refuses a value that is not in the container', async () => {
      post.mockResolvedValueOnce(gqlError('value does not exist', 'BAD_REQUEST'));
      await expect(
        run('removeDestination', {
          container: '1205',
          containerType: 'FQDN',
          value: 'x.example.com',
        })
      ).rejects.toThrow('removeDestination: value does not exist (BAD_REQUEST)');
    });
  });

  describe('listContainers', () => {
    it('lists every container with its type when no filter is given', async () => {
      const fqdn = { id: '1', name: 'domains', description: null, size: 4 };
      const ips = { id: '2', name: 'ips', description: 'x', size: 0 };
      const containers = [
        { __typename: 'FqdnContainer', ...fqdn },
        { __typename: 'IpAddressRangeContainer', ...ips },
      ];
      post.mockResolvedValueOnce(ok({ container: { list: { containers } } }));
      await expect(run('listContainers', {})).resolves.toEqual({
        containers: [
          { ...fqdn, type: 'FQDN' },
          { ...ips, type: 'IP_RANGE' },
        ],
        count: 2,
      });
      expect(sent(0).variables).toEqual({ accountId: ACCOUNT_ID, input: { refs: [], types: [] } });
    });
  });

  describe('listDestinations', () => {
    it('downloads and decodes the container file', async () => {
      const encodedFile = base64('IP Range\n192.0.2.10\n192.0.2.20-192.0.2.30, 198.51.100.1\n');
      post.mockResolvedValueOnce(
        ok({
          container: { ipAddressRange: { downloadFile: { id: '1205', name: 'ips', encodedFile } } },
        })
      );
      await expect(
        run('listDestinations', { container: '1205', containerType: 'IP_RANGE' })
      ).resolves.toEqual({
        container: { id: '1205', name: 'ips' },
        containerType: 'IP_RANGE',
        valueFound: null,
        destinations: ['192.0.2.10', '192.0.2.20-192.0.2.30', '198.51.100.1'],
        count: 3,
      });
      expect(sent(0).query).toContain('$input: DownloadIpAddressRangeContainerFileInput!');
      expect(sent(0).variables.input).toEqual({ by: 'ID', input: '1205' });
    });

    it.each([
      ['found', [{ id: '7', name: 'Domains' }], true],
      ['not found', [{ id: '8', name: 'other' }], false],
    ])('checks one value by container name (%s)', async (_title, containers, found) => {
      post.mockResolvedValueOnce(ok({ container: { fqdn: { searchFqdn: { containers } } } }));
      const result = await run('listDestinations', {
        containerBy: 'NAME',
        container: 'domains',
        containerType: 'FQDN',
        value: 'bad.example.com',
      });
      expect(result).toEqual({
        container: found ? { id: '7', name: 'Domains' } : { id: null, name: 'domains' },
        containerType: 'FQDN',
        valueFound: found,
        destinations: found ? ['bad.example.com'] : [],
        count: found ? 1 : 0,
      });
      expect(sent(0).query).toContain('$value: Fqdn!');
      expect(sent(0).variables).toEqual({ accountId: ACCOUNT_ID, value: 'bad.example.com' });
    });
  });

  describe('decodeContainerFile', () => {
    it('keeps a first line that is already a domain', () => {
      expect(decodeContainerFile('FQDN', base64('a.example.com\r\nb.example.com'))).toEqual([
        'a.example.com',
        'b.example.com',
      ]);
    });

    it('returns an empty list for an empty file', () => {
      expect(decodeContainerFile('FQDN', '')).toEqual([]);
    });
  });

  describe('createContainer', () => {
    it('creates an empty container and sends an empty description when none is given', async () => {
      post.mockResolvedValueOnce(
        ok({
          container: {
            fqdn: {
              createFromList: {
                container: { id: '9', name: 'soar-test-domains', description: '', size: 0 },
              },
            },
          },
        })
      );
      await expect(
        run('createContainer', { name: 'soar-test-domains', containerType: 'FQDN' })
      ).resolves.toEqual({
        container: { id: '9', name: 'soar-test-domains', description: '', size: 0, type: 'FQDN' },
      });
      expect(sent(0).query).toContain('$input: CreateFqdnContainerFromListInput!');
      expect(sent(0).variables).toEqual({
        accountId: ACCOUNT_ID,
        input: { name: 'soar-test-domains', description: '', values: [] },
      });
    });

    it('surfaces the Cato error for a duplicate name', async () => {
      post.mockResolvedValueOnce(gqlError('Container name already exists'));
      await expect(
        run('createContainer', { name: 'dup', containerType: 'IP_RANGE' })
      ).rejects.toThrow('createContainer: Container name already exists');
    });
  });
});
