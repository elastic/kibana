/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { getConnectorSpec } from '../../..';
import { CortexXdr } from './cortex_xdr';

const API_URL = 'https://api-mytenant.xdr.us.paloaltonetworks.com';

const createContext = () => {
  const request = jest.fn();
  const ctx = {
    client: { request },
    config: { apiUrl: API_URL },
    log: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
  } as unknown as ActionContext;
  return { ctx, request };
};

describe('Cortex XDR connector', () => {
  describe('definition', () => {
    it('is registered under .cortex_xdr for Agent Builder and Workflows', () => {
      expect(getConnectorSpec('.cortex_xdr')).toBe(CortexXdr);
      expect(CortexXdr.metadata.supportedFeatureIds).toEqual(['agentBuilder', 'workflows']);
      expect(CortexXdr.metadata.minimumLicense).toBe('enterprise');
      expect(CortexXdr.metadata.isTechnicalPreview).toBe(true);
      expect(CortexXdr.test?.enabled).toBe(true);
      expect((CortexXdr.auth?.types as Array<{ type: string }>).map(({ type }) => type)).toEqual([
        'cortex_xdr_advanced_key',
      ]);
    });

    it('has the 32 actions; only the low-risk ones are agent tools', () => {
      const read = [
        'getActionStatus',
        'getAuditLogs',
        'getCaseArtifacts',
        'getCaseDetails',
        'getCases',
        'getDeviceControlViolations',
        'getEndpoints',
        'getIndicators',
        'getIssues',
        'getPolicy',
        'getQuarantineStatus',
        'getRetrievedFileDetails',
        'getRiskyUsers',
        'getScriptResults',
        'getScripts',
        'getXqlResults',
        'runXqlQuery',
      ];
      const writeTools = [
        'addEndpointTag',
        'cancelScan',
        'removeEndpointTag',
        'scanEndpoint',
        'updateCase',
        'updateIssue',
      ];
      const notTools = [
        'allowlistFiles',
        'blocklistFiles',
        'insertIndicators',
        'isolateEndpoint',
        'quarantineFile',
        'restoreFile',
        'retrieveFile',
        'runScript',
        'unisolateEndpoint',
      ];
      expect(Object.keys(CortexXdr.actions).sort()).toEqual(
        [...read, ...writeTools, ...notTools].sort()
      );
      for (const [name, action] of Object.entries(CortexXdr.actions)) {
        expect([name, action.isTool]).toEqual([name, !notTools.includes(name)]);
        expect([name, action.scope === 'read']).toEqual([name, read.includes(name)]);
        expect(action.description?.length).toBeGreaterThan(60);
      }
    });

    it('names only existing actions in the skill text', () => {
      const named = [
        ...(CortexXdr.skill ?? '').matchAll(
          /`((?:get|run|update|scan|cancel|add|remove|retrieve|isolate|unisolate|quarantine|restore|blocklist|allowlist|insert)[A-Z][A-Za-z]+)`/g
        ),
      ].map(([, name]) => name);
      expect(named.length).toBeGreaterThan(8);
      for (const name of named) {
        expect(CortexXdr.actions).toHaveProperty(name);
      }
    });
  });

  describe('API URL', () => {
    it.each([
      API_URL,
      `${API_URL}/`,
      'https://api-my-tenant.xdr.eu.paloaltonetworks.com',
      'https://api-tenant1.xdr.us.gov.paloaltonetworks.com',
    ])('accepts the tenant API URL %s', (apiUrl) => {
      expect(CortexXdr.schema?.safeParse({ apiUrl }).success).toBe(true);
    });

    it.each([
      ['plain HTTP', 'http://api-mytenant.xdr.us.paloaltonetworks.com'],
      ['localhost', 'http://localhost:18082'],
      ['a loopback address', 'https://127.0.0.1'],
      ['another host', 'https://api.example.com'],
      ['a lookalike suffix', 'https://api-x.xdr.us.paloaltonetworks.com.evil.com'],
      ['a lookalike domain', 'https://api-x.xdr.us.evilpaloaltonetworks.com'],
      ['a host without the api- prefix', 'https://mytenant.xdr.us.paloaltonetworks.com'],
      ['a host without a region', 'https://api-mytenant.xdr.paloaltonetworks.com'],
      ['credentials', 'https://user:pass@api-mytenant.xdr.us.paloaltonetworks.com'],
      ['a port', 'https://api-mytenant.xdr.us.paloaltonetworks.com:8443'],
      ['a path', `${API_URL}/public_api/v1`],
      ['a query', `${API_URL}/?x=1`],
      ['a fragment', `${API_URL}/#x`],
      ['uppercase letters', 'https://API-MYTENANT.xdr.us.paloaltonetworks.com'],
      ['an empty URL', ''],
      ['two trailing slashes', `${API_URL}//`],
    ])('rejects %s', (_case, apiUrl) => {
      const result = CortexXdr.schema?.safeParse({ apiUrl });
      expect(result?.success).toBe(false);
      expect(JSON.stringify(result?.error?.issues)).toContain('Enter the API URL of your tenant');
    });
  });

  it('saves the API URL without surrounding spaces', () => {
    expect(CortexXdr.schema?.parse({ apiUrl: ` ${API_URL} ` })).toEqual({ apiUrl: API_URL });
  });

  describe('test connection', () => {
    it('reads one case and reports the total', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValueOnce({ status: 200, data: { reply: { TOTAL_COUNT: 0, DATA: [] } } });
      await expect(CortexXdr.test?.handler(ctx)).resolves.toEqual({ totalCases: 0 });
      expect(request).toHaveBeenCalledTimes(1);
      expect(request.mock.calls[0][0]).toMatchObject({
        method: 'POST',
        url: `${API_URL}/public_api/v1/case/search`,
        data: { request_data: { search_from: 0, search_to: 1 } },
      });
    });

    it('fails when the answer is not a case search result', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValueOnce({ status: 200, data: '<html>Sign in</html>' });
      await expect(CortexXdr.test?.handler(ctx)).rejects.toThrow(
        'did not answer with a Cortex XDR case search result'
      );
    });
  });
});
