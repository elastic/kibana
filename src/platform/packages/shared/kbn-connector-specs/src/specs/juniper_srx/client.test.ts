/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  buildXml,
  capItems,
  deviceWarnings,
  escapeXml,
  getBaseUrl,
  hasElement,
  isInactive,
  junosText,
  loadConfigurationBody,
  multipartPayload,
  readAnswer,
  rpcRequest,
  throwOnDeviceError,
  toArray,
} from './client';
import type { ActionContext } from '../../connector_spec';
import {
  COMMIT_SUCCESS,
  LOAD_SUCCESS,
  mockCtx,
  multipart,
  RPC_URL,
  xmlReply,
  xnmError,
} from './test_helpers';

const ctxWithUrl = (url: string) => ({ config: { url } }) as unknown as ActionContext;

describe('Juniper SRX device address', () => {
  it('accepts an https address with a port and returns only its origin', () => {
    expect(getBaseUrl(ctxWithUrl('https://srx.example.com:3443'))).toBe(
      'https://srx.example.com:3443'
    );
  });

  it.each([
    ['http://srx.example.com:3443', 'must use https'],
    ['http://127.0.0.1:3443', 'must use https'],
    ['https://user:secret@srx.example.com:3443', 'must not carry a user name'],
    ['https://srx.example.com:3443/?a=1', 'must not carry a query string'],
    ['https://srx.example.com:3443/#part', 'must not carry a query string'],
    // Only the origin is used, so a path would be dropped and the request would go elsewhere.
    ['https://proxy.example.com:443/srx', 'must not carry a path'],
    ['https://srx.example.com:3443/rpc', 'must not carry a path'],
  ])('refuses %s', (url, reason) => {
    expect(() => getBaseUrl(ctxWithUrl(url))).toThrow(reason);
  });
});

describe('request documents', () => {
  it('escapes every character that would change the document', () => {
    expect(escapeXml(`a&b<c>d"e'f`)).toBe('a&amp;b&lt;c&gt;d&quot;e&apos;f');
  });

  it('writes the set action out in full, because the device default is a merge', () => {
    expect(loadConfigurationBody(['set security address-book global address A 1.2.3.4/32'])).toBe(
      '<load-configuration action="set" format="text"><configuration-set>' +
        'set security address-book global address A 1.2.3.4/32' +
        '</configuration-set></load-configuration>'
    );
  });

  it('joins several statements with one newline each and escapes the whole block', () => {
    expect(loadConfigurationBody(['delete x <y>', 'delete z'])).toContain(
      '<configuration-set>delete x &lt;y&gt;\ndelete z</configuration-set>'
    );
  });

  it('builds an empty element, attributes and nested children', () => {
    expect(buildXml({ name: 'commit-configuration' })).toBe('<commit-configuration/>');
    expect(
      buildXml({
        name: 'get-configuration',
        attributes: { database: 'candidate', format: undefined },
        children: [{ name: 'configuration', children: [{ name: 'applications' }] }],
      })
    ).toBe(
      '<get-configuration database="candidate"><configuration><applications/></configuration></get-configuration>'
    );
  });
});

describe('reading an answer', () => {
  it('strips the multipart envelope the device wraps every reply in', async () => {
    const answer = await readAnswer(multipart('<a><b>1</b></a>'));
    expect(answer).toEqual({ format: 'xml', body: { a: { b: '1' } } });
  });

  it('ignores the part content type, because load-configuration announces text/plain for XML', async () => {
    const answer = await readAnswer(multipart(LOAD_SUCCESS, 'text/plain; charset=utf-8'));
    expect(answer.format).toBe('xml');
    expect(hasElement(answer.body, 'load-success')).toBe(true);
  });

  it('reads a multipart JSON part', async () => {
    const answer = await readAnswer(multipart('{"configuration":{}}', 'application/json'));
    expect(answer).toEqual({ format: 'json', body: { configuration: {} } });
  });

  it('returns a body with no boundary line whole, so a bare 401 text does not crash it', async () => {
    expect(await readAnswer('Failed to open session to execute RPC')).toEqual({
      format: 'text',
      body: 'Failed to open session to execute RPC',
    });
  });

  it('reads an empty body without splitting on a boundary that is not there', async () => {
    expect(await readAnswer('')).toEqual({ format: 'text', body: '' });
  });

  it('throws on a body that starts as JSON and does not parse, instead of reading it as text', async () => {
    await expect(readAnswer('{"configuration": {"security": ')).rejects.toThrow(
      'Juniper SRX: the device answered with JSON that could not be parsed'
    );
    await expect(readAnswer(multipart('[{"name": "a"', 'application/json'))).rejects.toThrow(
      'Start of the answer: [{"name": "a"'
    );
  });

  it('cuts the body it quotes when a damaged JSON answer is long', async () => {
    await expect(readAnswer(`{"a": "${'x'.repeat(1000)}`)).rejects.toThrow(/x{250}\.\.\.$/);
  });

  it('keeps a payload that is already parsed JSON', async () => {
    expect(await readAnswer({ configuration: {} })).toEqual({
      format: 'json',
      body: { configuration: {} },
    });
  });

  it('returns the payload of a multipart body and the body itself otherwise', () => {
    expect(multipartPayload(multipart('<a/>'))).toBe('<a/>');
    expect(multipartPayload('<a/>')).toBe('<a/>');
  });
});

describe('deciding success from the body, never from the status', () => {
  it('fails on an error element even though the device answered HTTP 200', async () => {
    const answer = await readAnswer(multipart(xnmError('no-such-rpc-at-all', 'syntax error')));
    expect(() => throwOnDeviceError('executeRpc', answer)).toThrow(
      'Juniper SRX executeRpc was refused by the device: syntax error (element no-such-rpc-at-all)'
    );
  });

  it('reports every error element of a reply that carries several', async () => {
    const answer = await readAnswer(
      multipart(
        '<rpc-reply xmlns:xnm="x"><xnm:error><message>first</message></xnm:error>' +
          '<xnm:error><message>second</message></xnm:error></rpc-reply>'
      )
    );
    expect(() => throwOnDeviceError('blockIp', answer)).toThrow('first; second');
  });

  it('treats a warning beside a success as a success, so a commit is not failed by it', async () => {
    const answer = await readAnswer(multipart(COMMIT_SUCCESS));
    expect(() => throwOnDeviceError('commitConfig', answer)).not.toThrow();
    expect(deviceWarnings(answer)).toEqual([
      "Policy 'default-permit' is placed below policies that use dynamic-applications",
    ]);
    expect(hasElement(answer.body, 'commit-success')).toBe(true);
  });

  it('passes a plain success through', async () => {
    const answer = await readAnswer(multipart(LOAD_SUCCESS));
    expect(() => throwOnDeviceError('blockIp', answer)).not.toThrow();
    expect(deviceWarnings(answer)).toEqual([]);
  });
});

describe('reading values out of the two JSON shapes', () => {
  it('reads an operational leaf, which sits under a data key inside an array', () => {
    expect(junosText([{ data: 'vSRX' }])).toBe('vSRX');
  });

  it('reads a configuration leaf, which is a direct value', () => {
    expect(junosText('SOAR-CONTAINMENT')).toBe('SOAR-CONTAINMENT');
    expect(junosText(['junos-ping'])).toBe('junos-ping');
    expect(junosText(7)).toBe('7');
  });

  it('reads an XML value that sits beside attributes', () => {
    expect(junosText({ _: 're0', $: { 'junos:style': 'normal' } })).toBe('re0');
  });

  it('gives nothing for an empty or valueless leaf', () => {
    expect(junosText(undefined)).toBeUndefined();
    expect(junosText([null])).toBeUndefined();
    expect(junosText('   ')).toBeUndefined();
  });

  it('drops the valueless members of a list and keeps a single item as a list', () => {
    expect(toArray([null, { name: 'a' }])).toEqual([{ name: 'a' }]);
    expect(toArray({ name: 'a' })).toEqual([{ name: 'a' }]);
    expect(toArray(undefined)).toEqual([]);
  });

  it('finds the inactive marker in both the JSON and the XML form', () => {
    expect(isInactive({ '@': { inactive: true }, name: 'p' })).toBe(true);
    expect(isInactive({ $: { inactive: 'inactive' }, name: 'p' })).toBe(true);
    expect(isInactive({ name: 'p' })).toBe(false);
  });
});

describe('the connector cap on a list answer', () => {
  it('cuts at the limit and says so', () => {
    expect(capItems([1, 2, 3], 2)).toEqual({ items: [1, 2], truncated: true });
  });

  it('leaves a list at the limit whole', () => {
    expect(capItems([1, 2], 2)).toEqual({ items: [1, 2], truncated: false });
  });
});

describe('sending a request', () => {
  it('posts the document to the one REST path and asks for XML by default', async () => {
    const request = jest.fn().mockResolvedValue(xmlReply(LOAD_SUCCESS));
    await rpcRequest(mockCtx({ request }), { action: 'blockIp', body: '<a/>' });
    expect(request).toHaveBeenCalledWith({
      method: 'POST',
      url: RPC_URL,
      headers: { 'Content-Type': 'application/xml', Accept: 'application/xml' },
      data: '<a/>',
    });
  });

  it('asks for JSON only when the action reads', async () => {
    const request = jest.fn().mockResolvedValue(xmlReply(LOAD_SUCCESS));
    await rpcRequest(mockCtx({ request }), {
      action: 'listApplications',
      body: '<a/>',
      json: true,
    });
    expect(request.mock.calls[0][0].headers.Accept).toBe('application/json');
  });

  it('sets no timeout, no redirect handling and sends the request exactly once', async () => {
    const request = jest.fn().mockResolvedValue(xmlReply(LOAD_SUCCESS));
    await rpcRequest(mockCtx({ request }), { action: 'blockIp', body: '<a/>' });
    expect(Object.keys(request.mock.calls[0][0]).sort()).toEqual([
      'data',
      'headers',
      'method',
      'url',
    ]);
    expect(request).toHaveBeenCalledTimes(1);
  });
});
