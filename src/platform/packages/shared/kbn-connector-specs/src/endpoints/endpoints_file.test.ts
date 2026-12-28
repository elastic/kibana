/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import fs from 'fs';
import path from 'path';
import { z } from '@kbn/zod/v4';
import { endpointsFileSchema, endpointsFileShape } from './endpoints_file';

const FIXTURES = path.join(__dirname, '__fixtures__');
const JSON_SCHEMA = path.join(__dirname, 'endpoints.schema.json');

const fixture = (name: string): unknown =>
  JSON.parse(fs.readFileSync(path.join(FIXTURES, `${name}.endpoints.json`), 'utf8'));

const messagesOf = (file: unknown): string[] => {
  const result = endpointsFileSchema.safeParse(file);
  return result.success ? [] : result.error.issues.map(({ message }) => message);
};

const zendesk = {
  variables: { subdomain: { label: 'Subdomain' } },
  servers: [{ id: 'api', url: 'https://{subdomain}.zendesk.com/api/v2', purpose: 'api' }],
};

describe('endpoints.json', () => {
  it.each(fs.readdirSync(FIXTURES).map((file) => file.replace('.endpoints.json', '')))(
    'accepts the %s example',
    (name) => {
      expect(messagesOf(fixture(name))).toEqual([]);
    }
  );

  it('matches the committed JSON Schema', () => {
    const generated = `${JSON.stringify(z.toJSONSchema(endpointsFileShape), null, 2)}\n`;
    if (process.env.UPDATE_ENDPOINTS_SCHEMA) {
      fs.writeFileSync(JSON_SCHEMA, generated);
    }
    expect(fs.readFileSync(JSON_SCHEMA, 'utf8')).toEqual(generated);
  });

  describe('runtime sameOriginAs', () => {
    const withRuntime = (sameOriginAs: string): unknown => ({
      servers: [],
      fromConfig: [{ field: 'apiUrl', in: 'config', kind: 'url', purpose: 'api' }],
      runtime: [{ id: 'files', purpose: 'download', sameOriginAs, reason: 'Download links.' }],
    });

    it('accepts the field of a fromConfig entry', () => {
      expect(messagesOf(withRuntime('apiUrl'))).toEqual([]);
    });

    it('rejects a name that is neither a server nor a fromConfig field', () => {
      expect(messagesOf(withRuntime('console'))).toContain(
        'No server has the id "console", and no fromConfig entry has that field.'
      );
    });
  });

  describe('rejects', () => {
    it.each([
      [
        'an undeclared variable',
        { servers: [{ id: 'api', url: 'https://{tenant}.example.com', purpose: 'api' }] },
        '{tenant} is not declared in variables.',
      ],
      [
        'an unused variable',
        { ...zendesk, variables: { ...zendesk.variables, region: { values: ['eu'] } } },
        '{region} is not used by any server.',
      ],
      [
        'a free whole host',
        {
          variables: { host: { label: 'Host' } },
          servers: [{ id: 'api', url: 'https://{host}', purpose: 'api' }],
        },
        '{host} is free, so it cannot be the whole host: use patterns or fromConfig.',
      ],
      [
        'a free label without a fixed domain',
        {
          variables: { tenant: { label: 'Tenant' }, tld: { values: ['com', 'eu'] } },
          servers: [{ id: 'api', url: 'https://{tenant}.vendor.{tld}', purpose: 'api' }],
        },
        '{tenant} is free, so the last two labels of the host must be fixed (or the server vendorServed).',
      ],
      [
        'a free variable in part of a path segment',
        {
          variables: { tenant: { label: 'Tenant' } },
          servers: [
            { id: 'token', url: 'https://login.example.com/t-{tenant}/token', purpose: 'token' },
          ],
        },
        '{tenant} is free, so it must be a whole path segment.',
      ],
      [
        'a free path variable after a whole-host variable, unless declared',
        {
          variables: { loginHost: { values: ['login.microsoftonline.com'] } },
          servers: [
            {
              id: 'token',
              url: 'https://{loginHost}/{tenant}/oauth2/v2.0/token',
              purpose: 'token',
            },
          ],
        },
        '{tenant} is not declared in variables.',
      ],
      [
        'a variable in the query string',
        {
          variables: { tenant: { label: 'Tenant' } },
          servers: [
            { id: 'api', url: 'https://api.example.com/v1?tenant={tenant}', purpose: 'api' },
          ],
        },
        'Variables cannot be used in the query string.',
      ],
      [
        'a listed host value that is not a host',
        {
          variables: { site: { values: ['example.com/evil?'] } },
          servers: [{ id: 'api', url: 'https://api.{site}', purpose: 'api' }],
        },
        '"example.com/evil?" is not a valid value for {site} where label uses it.',
      ],
      [
        'a variable that is both listed and free',
        {
          variables: { site: { label: 'Site', values: ['eu'] } },
          servers: [{ id: 'api', url: 'https://api.{site}.example.com', purpose: 'api' }],
        },
        'A variable is listed, pattern or free: give only one of values, patterns and label.',
      ],
      [
        'a combination that leaves a server variable unset',
        {
          variables: { pod: {}, domain: {} },
          servers: [{ id: 'shared', url: 'https://api.{pod}.{domain}', purpose: 'api' }],
          combinations: {
            field: 'region',
            label: 'Region',
            default: 'US2',
            options: { US2: { servers: ['shared'], values: { pod: 'qg2' } } },
          },
        },
        'Server "shared" needs {domain}, which the option does not set.',
      ],
      [
        'a chosen variable on a server no combination uses',
        {
          variables: { domain: {} },
          servers: [{ id: 'api', url: 'https://api.{domain}', purpose: 'api' }],
        },
        'Server "api" uses {domain}, which only combinations set, but no combination uses it.',
      ],
      [
        'a default that is not an option',
        {
          variables: { domain: {} },
          servers: [{ id: 'api', url: 'https://api.{domain}', purpose: 'api' }],
          combinations: {
            field: 'region',
            label: 'Region',
            default: 'US9',
            options: { US1: { servers: ['api'], values: { domain: 'vendor.com' } } },
          },
        },
        'The default "US9" is not an option.',
      ],
      [
        'a custom option on a variable without patterns',
        {
          variables: { domain: {} },
          servers: [{ id: 'api', url: 'https://api.{domain}', purpose: 'api' }],
          combinations: {
            field: 'region',
            label: 'Region',
            default: 'US1',
            options: { US1: { servers: ['api'], values: { domain: 'vendor.com' } } },
            custom: { option: 'CUSTOM', label: 'Custom', field: 'url', variable: 'domain' },
          },
        },
        '{domain} must be a declared variable with patterns.',
      ],
      [
        'a custom option named like a listed one',
        {
          variables: { host: { patterns: ['*.vendor.com'] } },
          servers: [{ id: 'api', url: 'https://{host}', purpose: 'api' }],
          combinations: {
            field: 'region',
            label: 'Region',
            default: 'US1',
            options: { US1: { servers: ['api'], values: {} } },
            custom: { option: 'US1', label: 'Custom', field: 'url', variable: 'host' },
          },
        },
        'The custom option "US1" is also a listed option.',
      ],
      [
        'a pattern on a bare TLD',
        {
          variables: { host: { patterns: ['*.com'] } },
          servers: [{ id: 'api', url: 'https://{host}', purpose: 'api' }],
        },
        'Invalid string: must match pattern /^\\*\\.[a-z0-9-]+(\\.[a-z0-9-]+)+$/',
      ],
      [
        'an unanchored match',
        {
          variables: { region: { label: 'Region', match: '[a-z]+-\\d' } },
          servers: [{ id: 'api', url: 'https://api.{region}.example.com', purpose: 'api' }],
        },
        'Anchor it with ^ and $.',
      ],
      [
        'a runtime host with both pattern and sameOriginAs',
        {
          ...zendesk,
          runtime: [
            {
              id: 'files',
              purpose: 'download',
              pattern: '*.zdusercontent.com',
              sameOriginAs: 'api',
              reason: 'Attachment URLs.',
            },
          ],
        },
        'Give exactly one of pattern and sameOriginAs.',
      ],
      [
        'a duplicate id',
        { ...zendesk, servers: [...zendesk.servers, ...zendesk.servers] },
        'The id "api" is used more than once.',
      ],
      [
        'a non-https server',
        { servers: [{ id: 'api', url: 'http://api.example.com', purpose: 'api' }] },
        'Write an https:// URL with no fragment.',
      ],
      ['an unknown key', { ...zendesk, hosts: ['api.example.com'] }, 'Unrecognized key: "hosts"'],
    ])('%s', (_, file, message) => {
      expect(messagesOf(file)).toContain(message);
    });
  });
});
