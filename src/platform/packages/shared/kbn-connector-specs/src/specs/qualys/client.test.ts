/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { nextIdMin, parseXml, qualysXml, text } from './client';
import { answer, httpError, mockCtx, simpleError } from './test_helpers';

const request = {
  action: 'listScans',
  method: 'GET' as const,
  path: '/api/3.0/fo/scan/',
  params: { action: 'list', state: undefined },
};

describe('Qualys client', () => {
  it('sends one request with X-Requested-With and leaves undefined parameters out', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(answer('<SCAN_LIST_OUTPUT/>'));
    await qualysXml(ctx, request);
    expect(ctx.client.request).toHaveBeenCalledTimes(1);
    expect(ctx.client.request.mock.calls[0][0]).toEqual({
      method: 'GET',
      url: 'https://qualysapi.qualys.com/api/3.0/fo/scan/',
      params: { action: 'list' },
      headers: { 'X-Requested-With': 'Kibana' },
      responseType: 'text',
    });
  });

  it('sends form parameters as an urlencoded body', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(answer('<SIMPLE_RETURN><RESPONSE/></SIMPLE_RETURN>'));
    await qualysXml(ctx, {
      ...request,
      method: 'POST',
      form: { scan_ref: 'scan/1.2', x: undefined },
    });
    expect(ctx.client.request.mock.calls[0][0]).toMatchObject({
      data: 'scan_ref=scan%2F1.2',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
  });

  it.each([401, 403, 409, 500])('throws HTTP %s once as the platform error', async (status) => {
    const ctx = mockCtx();
    const error = httpError(status, simpleError('1960', 'API rate limit exceeded'));
    ctx.client.request.mockRejectedValueOnce(error);
    await expect(qualysXml(ctx, request)).rejects.toBe(error);
    expect(ctx.client.request).toHaveBeenCalledTimes(1);
  });

  it('adds the action, the status, the Qualys text and the wait time to a rate limit message', async () => {
    const ctx = mockCtx();
    const error = httpError(409, simpleError('1960', 'This API cannot be run again yet'));
    Object.assign(error.response, { headers: { 'x-ratelimit-towait-sec': '60' } });
    ctx.client.request.mockRejectedValueOnce(error);
    const caught = await qualysXml(ctx, { ...request, action: 'listScans' }).catch((e) => e);
    expect(caught).toBe(error);
    expect(caught.message).toBe(
      'listScans failed: HTTP 409: Qualys error 1960: This API cannot be run again yet. Qualys asks to wait 60 seconds before the next call'
    );
    expect(caught.response.status).toBe(409);
  });

  it('adds the action and the status to an HTTP error whose body is not a Qualys error', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockRejectedValueOnce(httpError(401, 'Unauthorized'));
    await expect(qualysXml(ctx, request)).rejects.toThrow('listScans failed: HTTP 401');
  });

  it('names the Qualys code and text of a 400 answer and keeps its response', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockRejectedValueOnce(
      httpError(400, simpleError('1905', 'parameter option_title has invalid value'))
    );
    const error = await qualysXml(ctx, { ...request, action: 'launchScan' }).catch((e: Error) => e);
    expect((error as Error).message).toBe(
      'launchScan failed: Qualys error 1905: parameter option_title has invalid value'
    );
    expect((error as { response?: { status: number } }).response?.status).toBe(400);
  });

  it('rethrows a 400 answer that carries no Qualys error unchanged', async () => {
    const ctx = mockCtx();
    const error = httpError(400, 'Bad Request');
    ctx.client.request.mockRejectedValueOnce(error);
    await expect(qualysXml(ctx, request)).rejects.toBe(error);
  });

  it('fails a ticket API answer that carries an ERROR element', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(
      answer(
        `<REMEDIATION_TICKETS><ERROR number="1901">Unknown parameter 'limit'.</ERROR></REMEDIATION_TICKETS>`
      )
    );
    await expect(qualysXml(ctx, { ...request, action: 'listRemediationTickets' })).rejects.toThrow(
      "listRemediationTickets failed: Qualys error 1901: Unknown parameter 'limit'."
    );
  });

  it('refuses an answer that declares XML entities', async () => {
    await expect(parseXml('listScans', '<!DOCTYPE x [<!ENTITY a "b">]><x>&a;</x>')).rejects.toThrow(
      'listScans failed: the Qualys answer declares XML entities.'
    );
  });

  it.each([
    '<?xml version="1.0"?><!DOCTYPE x [<!entity a "b">]><x/>',
    '<!-- <x> --><!DOCTYPE x [<!ENTITY a "b">]><x/>',
  ])('refuses an entity declared in the prolog: %s', async (body) => {
    await expect(parseXml('listScans', body)).rejects.toThrow(
      'listScans failed: the Qualys answer declares XML entities.'
    );
  });

  it('parses an answer that quotes an entity declaration as text', async () => {
    const payload = '<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>';
    const parsed = await parseXml(
      'listVulnerabilities',
      `<?xml version="1.0"?><!DOCTYPE KNOWLEDGE_BASE_VULN_LIST_OUTPUT SYSTEM "x.dtd"><KNOWLEDGE_BASE_VULN_LIST_OUTPUT><VULN><QID>1</QID><DIAGNOSIS><![CDATA[${payload}]]></DIAGNOSIS><SOLUTION>Refuse &lt;!ENTITY&gt;</SOLUTION></VULN></KNOWLEDGE_BASE_VULN_LIST_OUTPUT>`
    );
    expect(parsed).toEqual({
      KNOWLEDGE_BASE_VULN_LIST_OUTPUT: {
        VULN: { QID: '1', DIAGNOSIS: payload, SOLUTION: 'Refuse <!ENTITY>' },
      },
    });
  });

  it('reads the next id_min from the WARNING URL, and only digits', () => {
    const warning = (url: string) => ({ WARNING: { CODE: '1980', URL: url } });
    expect(nextIdMin(warning('https://x/api/6.0/fo/asset/host/?action=list&id_min=1234'))).toBe(
      '1234'
    );
    expect(nextIdMin(warning('https://x/?action=list&id_min=12%2F..'))).toBeUndefined();
    expect(nextIdMin({})).toBeUndefined();
  });

  it('reads element text, including an element with attributes', () => {
    expect(text({ _: '72', severity: 'HIGH' })).toBe('72');
    expect(text('a')).toBe('a');
    expect(text({ DNS_DATA: {} })).toBeUndefined();
  });
});
