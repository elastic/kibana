/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { normalizeXml, panosRequest, xmlEscape, xpathLiteral } from './client';
import { API_URL, DG_XPATH, mockCtx, ok, panosError, xml } from './test_helpers';
import { runTestConnectivity } from './test_connectivity';

describe('PAN-OS client', () => {
  it('posts a form body to <origin>/api/ with type and action in the query', async () => {
    const ctx = mockCtx([ok()]);
    await panosRequest(ctx, {
      action: 'createAddress',
      query: { type: 'config', action: 'set' },
      form: {
        xpath: '/config/shared/address',
        element: '<entry name="a"/>',
        skipped: undefined,
      },
    });
    const [config] = ctx.client.request.mock.calls[0];
    expect(config).toEqual({
      method: 'POST',
      url: API_URL,
      params: { type: 'config', action: 'set' },
      data: 'xpath=%2Fconfig%2Fshared%2Faddress&element=%3Centry+name%3D%22a%22%2F%3E',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      responseType: 'text',
    });
  });

  it('throws status="error" with the action, the code and the device message', async () => {
    const ctx = mockCtx([panosError('12', 'Invalid object')]);
    await expect(
      panosRequest(ctx, {
        action: 'createRule',
        query: { type: 'config', action: 'set' },
      })
    ).rejects.toThrow('createRule failed: PAN-OS code 12: Invalid object');
  });

  it('returns a not-found error as notFound only when the action allows it', async () => {
    const allowed = await panosRequest(mockCtx([panosError('7', 'No such node')]), {
      action: 'getRule',
      query: { type: 'config', action: 'get' },
      allowNotFound: true,
    });
    expect(allowed).toMatchObject({
      status: 'error',
      code: '7',
      notFound: true,
    });
    await expect(
      panosRequest(mockCtx([panosError('13', 'not found')]), {
        action: 'commitStatus',
        query: { type: 'op' },
      })
    ).rejects.toThrow('commitStatus failed: PAN-OS code 13: not found');
  });

  it('accepts only the listed extra codes', async () => {
    const response = await panosRequest(mockCtx([panosError('14', 'already at top')]), {
      action: 'moveRule',
      query: { type: 'config', action: 'move' },
      acceptCodes: ['14'],
    });
    expect(response).toMatchObject({
      code: '14',
      message: 'already at top',
      notFound: false,
    });
  });

  it('refuses an HTML page answered with HTTP 200', async () => {
    const ctx = mockCtx([{ status: 200, headers: {}, data: '<html><body>Login</body></html>' }]);
    await expect(
      panosRequest(ctx, {
        action: 'getAddress',
        query: { type: 'config', action: 'get' },
      })
    ).rejects.toThrow('getAddress: the answer (HTTP 200) is not a PAN-OS XML API response');
  });

  it('lets a non-2xx answer through as the platform error', async () => {
    const ctx = mockCtx([]);
    const platformError = Object.assign(new Error('Request failed with status code 403'), {
      response: { status: 403 },
    });
    ctx.client.request.mockRejectedValueOnce(platformError);
    await expect(
      panosRequest(ctx, {
        action: 'listRules',
        query: { type: 'config', action: 'get' },
      })
    ).rejects.toBe(platformError);
    expect(ctx.client.request).toHaveBeenCalledTimes(1);
  });

  it('adds the PAN-OS code and message of a non-2xx XML answer to the platform error', async () => {
    const ctx = mockCtx([]);
    const platformError = Object.assign(new Error('Request failed with status code 403'), {
      response: {
        status: 403,
        data: "<response status = 'error' code = '403'><result><msg>API Error: Invalid Credential</msg></result></response>",
      },
    });
    ctx.client.request.mockRejectedValueOnce(platformError);
    const thrown = await panosRequest(ctx, {
      action: 'listRules',
      query: { type: 'config', action: 'get' },
    }).catch((error) => error);
    expect(thrown).toBe(platformError);
    expect(thrown.message).toBe(
      'listRules failed: Request failed with status code 403: PAN-OS code 403: API Error: Invalid Credential'
    );
    expect(thrown.response.status).toBe(403);
  });

  it('escapes XML and quotes XPath literals', () => {
    expect(xmlEscape(`a&b<c>"d"'e'`)).toBe('a&amp;b&lt;c&gt;&quot;d&quot;&apos;e&apos;');
    expect(xpathLiteral('plain')).toBe("'plain'");
    expect(xpathLiteral("o'brien")).toBe(`"o'brien"`);
    expect(() => xpathLiteral(`a'b"c`)).toThrow('contains both');
  });

  it('normalises entry, member and line to arrays and members to strings', () => {
    expect(
      normalizeXml({
        entry: { name: 'a', static: { member: 'x' } },
        msg: { line: 'one' },
      })
    ).toEqual({
      entry: [{ name: 'a', static: { member: ['x'] } }],
      msg: { line: ['one'] },
    });
    expect(normalizeXml({ member: [{ _: 'tag1', timeout: '60' }, 'tag2'] }, undefined)).toEqual({
      member: ['tag1', 'tag2'],
    });
  });

  it('reads a member or line with only audit attributes as empty text', async () => {
    const audit = 'admin="kibana-connector" dirtyId="16" time="2026/12/03 18:28:23"';
    const ctx = mockCtx([
      ok(`<result><static><member ${audit}/><member ${audit}>a1</member></static></result>`),
    ]);
    const response = await panosRequest(ctx, {
      action: 'getAddressGroup',
      query: { type: 'config', action: 'get' },
    });
    expect(response.result).toEqual({ static: { member: ['', 'a1'] } });
  });

  it('drops the audit attributes of uncommitted nodes and keeps other attributes and elements', async () => {
    const audit = 'admin="kibana-connector" dirtyId="16" time="2026/12/03 18:28:23"';
    const ctx = mockCtx([
      ok(
        `<result total-count="1" count="1"><entry name="r1" ${audit} uuid="1b21992c"><from ${audit}><member>any</member></from><action ${audit}>deny</action><description ${audit}>before</description><recurring ${audit}><hourly ${audit}/></recurring><schedule><time>02:00</time></schedule><tag><member timeout="60">t1</member></tag></entry></result>`
      ),
    ]);
    const response = await panosRequest(ctx, {
      action: 'getRule',
      query: { type: 'config', action: 'get' },
    });
    expect(response.result).toEqual({
      'total-count': '1',
      count: '1',
      entry: [
        {
          name: 'r1',
          uuid: '1b21992c',
          from: { member: ['any'] },
          action: 'deny',
          description: 'before',
          recurring: { hourly: '' },
          schedule: { time: '02:00' },
          tag: { member: ['t1'] },
        },
      ],
    });
  });
});

describe('test connectivity', () => {
  it('reads only the name of the device group and reports it found', async () => {
    const ctx = mockCtx([ok('<result total-count="1" count="1"><entry name="dg-lab"/></result>')]);
    await expect(runTestConnectivity(ctx)).resolves.toEqual({
      message: 'Connected to the PAN-OS panorama: device group dg-lab found.',
    });
    expect(
      Object.fromEntries(new URLSearchParams(ctx.client.request.mock.calls[0][0].data))
    ).toEqual({ xpath: `${DG_XPATH}/@name` });
  });

  it('fails when the device group does not exist', async () => {
    const ctx = mockCtx([xml('<result total-count="0" count="0"/>', 'success', '19')]);
    await expect(runTestConnectivity(ctx)).rejects.toThrow(
      'Connected, but the device group dg-lab does not exist on this panorama.'
    );
  });

  it('refuses a Panorama connection without a device group before sending', async () => {
    const ctx = mockCtx([], {
      url: 'https://panorama.example.com',
      connectionMode: 'panorama',
    });
    await expect(runTestConnectivity(ctx)).rejects.toThrow('has no device group');
    expect(ctx.client.request).not.toHaveBeenCalled();
  });
});
