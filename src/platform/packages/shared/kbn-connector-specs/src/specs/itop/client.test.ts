/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { AxiosError } from 'axios';
import {
  contains,
  getObject,
  itopRequest,
  quote,
  searchObjects,
  toHtml,
  toSavedText,
} from './client';
import {
  answering,
  API_URL,
  INVALID_LOGIN,
  itopObject,
  makeCtx,
  NOTHING_FOUND,
  sentOperation,
} from './test_helpers';

const NOT_ITOP =
  'iTop did not return an API response. Check that the configured URL points at iTop and not at a portal or a proxy.';
const listOperations = { operation: 'list_operations' };

describe('iTop client', () => {
  describe('itopRequest', () => {
    it('posts one form with the operation as JSON', async () => {
      const body = { code: 0, message: 'Operations: 7', version: '1.4', operations: [] };
      const request = answering(body);
      await expect(itopRequest(makeCtx(request), listOperations)).resolves.toEqual(body);
      expect(request.mock.calls).toEqual([
        [
          {
            method: 'POST',
            url: API_URL,
            params: { version: '1.4' },
            data: new URLSearchParams({ json_data: '{"operation":"list_operations"}' }),
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          },
        ],
      ]);
      expect(String(request.mock.calls[0][0].data)).toBe(
        'json_data=%7B%22operation%22%3A%22list_operations%22%7D'
      );
    });

    it.each([
      ['https://itop.example.com/', API_URL],
      ['https://example.com:8443/itop', 'https://example.com:8443/itop/webservices/rest.php'],
      ['https://example.com/itop//', 'https://example.com/itop/webservices/rest.php'],
    ])('keeps the folder of %s', async (url, expected) => {
      const request = answering({ code: 0, message: null });
      await itopRequest(makeCtx(request, url), listOperations);
      expect(request.mock.calls[0][0].url).toBe(expected);
    });

    // iTop sends all of these with HTTP 200.
    it.each([
      [INVALID_LOGIN],
      [{ code: 3, message: "Error: Missing parameter 'json_data'" }],
      [{ code: 100, message: 'Error: Invalid object Incident::99999' }],
      [
        {
          code: 100,
          message: "Invalid stimulus: 'ev_resolve' on the object I-000006 in state 'new'",
          objects: null,
        },
      ],
    ])('throws the code and the message of %j', async (body) => {
      const request = answering(body);
      await expect(itopRequest(makeCtx(request), listOperations)).rejects.toThrow(
        `iTop refused the request (code ${body.code}): ${body.message}`
      );
      expect(request).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['a sign-in page', '<!DOCTYPE html><html><body>Sign in</body></html>'],
      [
        'PHP warnings before the JSON',
        '<br />\n<b>Warning</b>:  hex2bin(): Hexadecimal input string must have an even length<br />\n{"code":1,"message":"Error: Invalid login"}',
      ],
      ['an empty body', ''],
      ['JSON of another service', { status: 'ok' }],
    ])('refuses %s', async (_label, body) => {
      await expect(itopRequest(makeCtx(answering(body)), listOperations)).rejects.toThrow(NOT_ITOP);
    });

    it('rethrows an HTTP error unchanged', async () => {
      const error = new AxiosError('Request failed with status code 404');
      await expect(
        itopRequest(makeCtx(jest.fn().mockRejectedValue(error)), listOperations)
      ).rejects.toBe(error);
      expect(error.message).toBe('Request failed with status code 404');
    });
  });

  describe('searchObjects', () => {
    const search = { class: 'Incident', key: 'SELECT Incident', output_fields: 'id,ref' };

    it('returns the total of all the pages and the objects of this one', async () => {
      const request = answering({
        code: 0,
        message: 'Found: 9',
        objects: {
          ...itopObject('Incident', { id: '5', ref: 'I-000007' }),
          ...itopObject('Incident', { id: '6', ref: 'I-000010' }),
        },
      });
      await expect(searchObjects(makeCtx(request), search, { limit: 2, page: 2 })).resolves.toEqual(
        {
          total: 9,
          items: [
            { class: 'Incident', id: '5', ref: 'I-000007' },
            { class: 'Incident', id: '6', ref: 'I-000010' },
          ],
        }
      );
      expect(sentOperation(request)).toEqual({
        operation: 'core/get',
        ...search,
        limit: '2',
        page: '2',
      });
    });

    it.each([
      [NOTHING_FOUND, 0],
      // A page after the last one.
      [{ code: 0, message: 'Found: 9', objects: null }, 9],
    ])('does not fail on %j', async (body, total) => {
      const request = answering(body);
      await expect(searchObjects(makeCtx(request), search, {})).resolves.toEqual({
        total,
        items: [],
      });
      expect(sentOperation(request)).toMatchObject({ limit: '20', page: '1' });
    });
  });

  describe('getObject', () => {
    const read = { class: 'Incident', key: '8', output_fields: 'id,ref' };

    it('returns the object with its class', async () => {
      const request = answering({
        code: 0,
        message: 'Found: 1',
        objects: itopObject('Incident', { id: '8', ref: 'I-000013' }),
      });
      await expect(getObject(makeCtx(request), read, 'Incident')).resolves.toEqual({
        class: 'Incident',
        id: '8',
        ref: 'I-000013',
      });
      expect(sentOperation(request)).toEqual({ operation: 'core/get', ...read });
    });

    it('fails when iTop finds nothing, which it answers with code 0', async () => {
      await expect(
        getObject(makeCtx(answering(NOTHING_FOUND)), { ...read, key: '9999' }, 'Incident')
      ).rejects.toThrow(
        'iTop found no Incident with ID 9999, or the account has no right to see it.'
      );
    });
  });

  // Each expected text is in a query that iTop ran as a plain search on the left value.
  describe('OQL values', () => {
    it.each([
      ["It's", String.raw`'%It\'s%'`],
      ['\\', String.raw`'%\\\\%'`],
      ['100%', String.raw`'%100\\%%'`],
      ['%', String.raw`'%\\%%'`],
      ['_ €', String.raw`'%\\_ €%'`],
      ['"éà"', `'%"éà"%'`],
      ['line 1\nline 2', "'%line 1\nline 2%'"],
      ['a\u0000b', "'%a\u0000b%'"],
      [':current_user_id', String.raw`'%:current\\_user\\_id%'`],
      ["x' OR 1=1 OR title = 'x", String.raw`'%x\' OR 1=1 OR title = \'x%'`],
      ["x\\' OR 1=1 OR title = \\'x", String.raw`'%x\\\\\' OR 1=1 OR title = \\\\\'x%'`],
      [
        "' UNION SELECT User WHERE login LIKE '%",
        String.raw`'%\' UNION SELECT User WHERE login LIKE \'\\%%'`,
      ],
    ])('searches for %j as plain text', (value, expected) => {
      expect(contains(value)).toBe(expected);
    });

    it.each([
      ['10.0.0.5', "'10.0.0.5'"],
      ["x' OR 1=1 OR title = 'x", String.raw`'x\' OR 1=1 OR title = \'x'`],
      ['x\\', String.raw`'x\\'`],
    ])('quotes %j', (value, expected) => {
      expect(quote(value)).toBe(expected);
    });
  });

  describe('text', () => {
    it('is written as HTML that iTop does not cut', () => {
      // Without this, iTop saves only "Process" and answers that the ticket is created.
      expect(toHtml('Process <unknown> "x" it\'s started\nif a < b && c > d\n\nlast line')).toBe(
        'Process &lt;unknown&gt; &quot;x&quot; it&#39;s started<br>if a &lt; b &amp;&amp; c &gt; d<br><br>last line'
      );
    });

    it.each([
      ['line 1\r\nline 2', 'line 1<br>line 2'],
      ['line 1\rline 2', 'line 1<br>line 2'],
      ['<img src=x>last', '&lt;img src=x&gt;last'],
      ['<script>alert(1)</script> &amp;', '&lt;script&gt;alert(1)&lt;/script&gt; &amp;amp;'],
    ])('writes %j without running its markup', (value, expected) => {
      expect(toHtml(value)).toBe(expected);
    });

    it('is searched for as iTop saves it, with quotes and apostrophes left as they are', () => {
      expect(toSavedText('Process <unknown> "x" it\'s started, if a < b && c > d')).toBe(
        'Process &lt;unknown&gt; "x" it\'s started, if a &lt; b &amp;&amp; c &gt; d'
      );
    });
  });
});
