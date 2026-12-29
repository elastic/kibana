/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { TenableVm } from './tenable_vm';
import { API, ctx, httpError, mockClient, run, sent } from './test_helpers';

const AGENT_TOOLS = [
  'getPlugin',
  'getScan',
  'getScanHistory',
  'getScanResults',
  'listAssetTags',
  'listScanners',
  'listScans',
  'listTagValues',
  'searchAssets',
  'searchVulnerabilities',
];

describe('TenableVm', () => {
  it('has the metadata, auth type and feature ids of the connector', () => {
    expect(TenableVm.metadata).toMatchObject({
      id: '.tenable_vm',
      displayName: 'Tenable Vulnerability Management',
      minimumLicense: 'enterprise',
      isTechnicalPreview: true,
      supportedFeatureIds: ['agentBuilder', 'workflows'],
    });
    expect(TenableVm.auth?.types).toEqual([
      expect.objectContaining({
        type: 'api_key_header',
        defaults: { headerField: 'X-ApiKeys' },
        overrides: {
          meta: {
            'X-ApiKeys': expect.objectContaining({
              placeholder: 'accessKey={{YOUR_ACCESS_KEY}};secretKey={{YOUR_SECRET_KEY}}',
            }),
          },
        },
      }),
    ]);
  });

  it('exposes the 20 actions, with only the read actions as agent tools', () => {
    const { actions } = TenableVm;
    expect(Object.keys(actions)).toHaveLength(20);
    const tools = Object.keys(actions).filter((name) => actions[name].isTool);
    expect(tools.sort()).toEqual(AGENT_TOOLS);
    expect(actions.stopScan.scope).toBe('destroy');
    expect(actions.untagAssets.scope).toBe('destroy');
    expect(actions.launchScan.scope).toBe('write');
    expect(actions.tagAssets.scope).toBe('write');
  });

  describe('test', () => {
    const test = async (context: typeof ctx) => {
      if (!TenableVm.test) throw new Error('the connector has no test');
      return TenableVm.test.handler(context);
    };

    it('lists the scans and reports how many the user sees', async () => {
      mockClient.request.mockResolvedValue({ data: { scans: [{ id: 45 }], folders: [] } });
      expect(await test(ctx)).toEqual({
        message: 'Connected to Tenable Vulnerability Management (1 scans visible)',
      });
      expect(sent()).toEqual({ method: 'GET', url: `${API}/scans` });
    });

    it('passes with scans null, which Tenable sends when the user sees no scan', async () => {
      mockClient.request.mockResolvedValue({ data: { scans: null, folders: [] } });
      expect(await test(ctx)).toEqual({
        message: 'Connected to Tenable Vulnerability Management (0 scans visible)',
      });
    });

    it('fails on a body without a scans list, such as an HTML page', async () => {
      mockClient.request.mockResolvedValue({ data: '<html>login</html>' });
      await expect(test(ctx)).rejects.toThrow('no scans list');
    });

    it('fails with HTTP 401 for wrong keys', async () => {
      mockClient.request.mockRejectedValue(httpError(401, { error: 'Invalid Credentials' }));
      await expect(test(ctx)).rejects.toThrow('test failed (HTTP 401): Invalid Credentials');
    });
  });

  describe('request errors', () => {
    const download = () =>
      run('downloadScanExport', { scanId: '45', fileId: '123456', format: 'csv' });

    it('reads the Tenable message from a binary error body and ignores one that is not JSON', async () => {
      mockClient.request.mockRejectedValueOnce(
        httpError(404, Buffer.from('{"error":"File not found"}'))
      );
      await expect(download()).rejects.toThrow(
        'downloadScanExport failed (HTTP 404): File not found'
      );
      const { buffer } = new Uint8Array(Buffer.from('{"message":"Export expired"}'));
      mockClient.request.mockRejectedValueOnce(httpError(410, buffer));
      await expect(download()).rejects.toThrow(
        'downloadScanExport failed (HTTP 410): Export expired'
      );
      mockClient.request.mockRejectedValueOnce(
        httpError(502, Buffer.from('<html>Bad Gateway</html>'))
      );
      await expect(download()).rejects.toThrow(/^downloadScanExport failed \(HTTP 502\)$/);
    });
  });
});
