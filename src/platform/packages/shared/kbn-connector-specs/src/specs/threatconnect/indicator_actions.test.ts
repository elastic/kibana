/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API, IND_ID, REPEAT, httpError, mockClient, ok, parse, run, sent } from './test_helpers';

describe('indicator actions', () => {
  describe('lookupIndicator', () => {
    it('searches every readable owner by value with tags, attributes and groups', async () => {
      const page = { data: [{ id: IND_ID, summary: '1.2.3.4' }], status: 'Success' };
      ok(page);
      await expect(run('lookupIndicator', { value: ' 1.2.3.4 ' })).resolves.toEqual(page);
      expect(sent()).toEqual({
        method: 'GET',
        url: `${API}/indicators`,
        params: {
          tql: 'summary EQ "1.2.3.4"',
          fields: ['tags', 'attributes', 'associatedGroups'],
        },
        ...REPEAT,
      });
    });

    it('looks up by id, narrows by type and owner, and escapes TQL literals', async () => {
      ok({ data: [] });
      await run('lookupIndicator', { indicatorId: IND_ID, type: 'Host', owner: 'Elastic' });
      expect(sent().params).toEqual({
        tql: `id EQ ${IND_ID} AND typeName EQ "Host"`,
        fields: ['tags', 'attributes', 'associatedGroups'],
        owner: 'Elastic',
      });
      mockClient.request.mockReset();
      ok({ data: [] });
      await run('lookupIndicator', { value: 'a"b\\c\'d`e' });
      expect(sent().params.tql).toBe('summary EQ "a\\"b\\\\c\\\'d\\`e"');
    });

    it.each([
      ['a'.repeat(32), 'value1'],
      ['B'.repeat(40), 'value2'],
      ['c'.repeat(64), 'value3'],
    ])('matches one hash of a File with several hashes, case %#', async (hash, parameter) => {
      ok({ data: [] });
      await run('lookupIndicator', { value: hash, type: 'File' });
      expect(sent().params.tql).toBe(
        `(summary EQ "${hash}" OR ${parameter} EQ "${hash}") AND typeName EQ "File"`
      );
    });

    it.each(['a'.repeat(33), 'z'.repeat(32)])('matches only the summary for %s', async (value) => {
      ok({ data: [] });
      await run('lookupIndicator', { value });
      expect(sent().params.tql).toBe(`summary EQ "${value}"`);
    });

    it('refuses both or neither of value and indicatorId', () => {
      const both = parse('lookupIndicator', { value: 'x', indicatorId: 1 });
      expect(both.error?.issues[0].message).toBe(
        'lookupIndicator: give exactly one of value or indicatorId'
      );
      expect(parse('lookupIndicator', {}).success).toBe(false);
    });

    it('keeps the axios error and puts the action, status and vendor message in front', async () => {
      const error = httpError(401, { status: 'Error', message: 'Access is denied' });
      mockClient.request.mockRejectedValueOnce(error);
      await expect(run('lookupIndicator', { value: 'x' })).rejects.toBe(error);
      expect(error.message).toBe('lookupIndicator: 401 Access is denied');
      expect(error.response?.status).toBe(401);
    });

    it('keeps the axios message when the body has none', async () => {
      mockClient.request.mockRejectedValueOnce(httpError(503, '<html/>'));
      await expect(run('lookupIndicator', { value: 'x' })).rejects.toThrow(
        'lookupIndicator: 503 Request failed with status code 503'
      );
    });
  });

  describe('createIndicator', () => {
    it('sends the value in its type field with tags, attributes, description and labels', async () => {
      ok({ data: { id: IND_ID }, status: 'Success' });
      await expect(
        run('createIndicator', {
          type: 'Host',
          value: 'bad.example.com',
          rating: 4.5,
          confidence: 80,
          active: true,
          tags: ['phishing'],
          attributes: [{ type: 'Source', value: 'SOC' }],
          description: 'Seen in a phishing mail',
          securityLabels: ['TLP:AMBER'],
          owner: 'Elastic',
        })
      ).resolves.toEqual({ data: { id: IND_ID }, status: 'Success' });
      expect(sent()).toEqual({
        method: 'POST',
        url: `${API}/indicators`,
        data: {
          type: 'Host',
          hostName: 'bad.example.com',
          rating: 4.5,
          confidence: 80,
          active: true,
          tags: { data: [{ name: 'phishing' }] },
          attributes: {
            data: [
              { type: 'Source', value: 'SOC' },
              { type: 'Description', value: 'Seen in a phishing mail', default: true },
            ],
          },
          securityLabels: { data: [{ name: 'TLP:AMBER' }] },
        },
        params: { owner: 'Elastic' },
        ...REPEAT,
      });
    });

    it.each([
      ['a'.repeat(32), 'md5'],
      ['b'.repeat(40), 'sha1'],
      ['C'.repeat(64), 'sha256'],
    ])('puts a File hash of length %#-th kind in %s', async (value, field) => {
      ok({ data: {} });
      await run('createIndicator', { type: 'File', value });
      expect(sent()).toEqual({
        method: 'POST',
        url: `${API}/indicators`,
        data: { type: 'File', [field]: value },
      });
    });

    it('sends the registry value name and type for a Registry Key', async () => {
      ok({ data: {} });
      await run('createIndicator', {
        type: 'Registry Key',
        value: 'HKEY_LOCAL_MACHINE\\Software\\Run',
        registryValueName: 'evil',
        registryValueType: 'REG_SZ',
      });
      expect(sent().data).toEqual({
        type: 'Registry Key',
        'Key Name': 'HKEY_LOCAL_MACHINE\\Software\\Run',
        'Value Name': 'evil',
        'Value Type': 'REG_SZ',
      });
    });

    it('refuses registry fields on other types, a missing one on Registry Key and a bad hash', () => {
      expect(
        parse('createIndicator', { type: 'Host', value: 'x', registryValueName: 'a' }).error
          ?.issues[0].message
      ).toBe(
        'createIndicator: registryValueName and registryValueType are required for type Registry Key and refused for other types'
      );
      expect(parse('createIndicator', { type: 'Registry Key', value: 'k' }).success).toBe(false);
      const registryKey = { type: 'Registry Key', value: 'k', registryValueType: 'REG_SZ' };
      expect(
        parse('createIndicator', { ...registryKey, registryValueName: 'n'.repeat(2048) }).success
      ).toBe(true);
      expect(
        parse('createIndicator', { ...registryKey, registryValueName: 'n'.repeat(2049) }).success
      ).toBe(false);
      expect(
        parse('createIndicator', { type: 'File', value: 'z'.repeat(32) }).error?.issues[0].message
      ).toBe('createIndicator: a File value must be one MD5, SHA1 or SHA256 hex hash');
      expect(parse('createIndicator', { type: 'Host', value: 'x', unknown: 1 }).success).toBe(
        false
      );
    });
  });

  it('updateIndicator sends only the given fields', async () => {
    ok({ data: { id: IND_ID } });
    await run('updateIndicator', { indicatorId: IND_ID, confidence: 10, falsePositiveFlag: true });
    expect(sent()).toEqual({
      method: 'PUT',
      url: `${API}/indicators/${IND_ID}`,
      data: { confidence: 10, falsePositiveFlag: true },
    });
    expect(parse('updateIndicator', { indicatorId: IND_ID }).error?.issues[0].message).toBe(
      'updateIndicator: give at least one of rating, confidence, active or falsePositiveFlag'
    );
    expect(parse('updateIndicator', { indicatorId: IND_ID, confidence: 100 }).success).toBe(true);
    expect(parse('updateIndicator', { indicatorId: IND_ID, confidence: 101 }).success).toBe(false);
  });

  it.each(['listIndicators', 'listCases'])('%s takes a tql of up to 4000 characters', (name) => {
    expect(parse(name, { tql: 'a'.repeat(4000) }).success).toBe(true);
    expect(parse(name, { tql: 'a'.repeat(4001) }).success).toBe(false);
  });

  describe('listIndicators', () => {
    it('sends no tql without a filter and asks for 25 items by default', async () => {
      ok({ data: [] });
      await run('listIndicators', {});
      expect(sent()).toEqual({
        method: 'GET',
        url: `${API}/indicators`,
        params: { resultLimit: 25 },
        ...REPEAT,
      });
    });

    it('ANDs the caller TQL in parentheses with the type and tag clauses and pages', async () => {
      const page = { data: [{ id: 1 }], next: `${API}/indicators?resultStart=10` };
      ok(page);
      await expect(
        run('listIndicators', {
          tql: 'rating > 3 OR confidence > 70',
          type: 'URL',
          tag: 'apt"28',
          sorting: 'dateAdded DESC',
          resultStart: 0,
          resultLimit: 10,
          owner: 'Elastic',
        })
      ).resolves.toEqual(page);
      expect(sent().params).toEqual({
        tql: '(rating > 3 OR confidence > 70) AND typeName EQ "URL" AND tag EQ "apt\\"28"',
        sorting: 'dateAdded DESC',
        resultStart: 0,
        resultLimit: 10,
        owner: 'Elastic',
      });
    });

    it('bounds the page size', () => {
      expect(parse('listIndicators', { resultLimit: 100 }).success).toBe(true);
      expect(parse('listIndicators', { resultLimit: 101 }).success).toBe(false);
      expect(parse('listIndicators', { resultLimit: 0 }).success).toBe(false);
    });
  });

  it.each([[undefined], ['delete'], ['replace']])('tagIndicator sends mode %s', async (mode) => {
    ok({ data: { tags: { data: [{ name: 'a' }] } } });
    await run('tagIndicator', { indicatorId: IND_ID, tags: ['a'], ...(mode ? { mode } : {}) });
    expect(sent()).toEqual({
      method: 'PUT',
      url: `${API}/indicators/${IND_ID}`,
      data: { tags: { data: [{ name: 'a' }], ...(mode ? { mode } : {}) } },
      params: { fields: ['tags'] },
      ...REPEAT,
    });
  });

  it('tagIndicator refuses an empty tag list and a tag over 128 characters', () => {
    expect(parse('tagIndicator', { indicatorId: 1, tags: [] }).success).toBe(false);
    expect(parse('tagIndicator', { indicatorId: 1, tags: ['x'.repeat(129)] }).success).toBe(false);
    expect(parse('tagIndicator', { indicatorId: 1, tags: ['x'.repeat(128)] }).success).toBe(true);
  });

  it('addIndicatorAttribute posts the attribute with the indicator id', async () => {
    ok({ data: { id: 9 } });
    await run('addIndicatorAttribute', {
      indicatorId: IND_ID,
      type: 'Source',
      value: 'SOC',
      source: 'Elastic',
      default: true,
      owner: 'Elastic',
    });
    expect(sent()).toEqual({
      method: 'POST',
      url: `${API}/indicatorAttributes`,
      data: { indicatorId: IND_ID, type: 'Source', value: 'SOC', source: 'Elastic', default: true },
      params: { owner: 'Elastic' },
      ...REPEAT,
    });
  });

  it('deleteIndicator deletes by id and throws the 404 of a second delete', async () => {
    ok({ status: 'Success', message: 'Deleted' });
    await expect(run('deleteIndicator', { indicatorId: IND_ID })).resolves.toEqual({
      status: 'Success',
      message: 'Deleted',
    });
    expect(sent()).toEqual({ method: 'DELETE', url: `${API}/indicators/${IND_ID}` });
    mockClient.request.mockRejectedValueOnce(
      httpError(404, { message: `Unable to find indicator id=${IND_ID}` })
    );
    await expect(run('deleteIndicator', { indicatorId: IND_ID })).rejects.toThrow(
      `deleteIndicator: 404 Unable to find indicator id=${IND_ID}`
    );
  });

  it.each([
    ['deleteIndicator', { indicatorId: 0 }],
    ['deleteIndicator', { indicatorId: 1.5 }],
    ['deleteIndicator', { indicatorId: Number.MAX_SAFE_INTEGER + 2 }],
    ['addIndicatorAttribute', { indicatorId: 1, type: 'Source', value: 'x'.repeat(102401) }],
    ['lookupIndicator', { value: 'x'.repeat(2049) }],
    ['createIndicator', { type: 'Host', value: 'x', rating: 5.1 }],
    ['createIndicator', { type: 'Host', value: 'x', confidence: 101 }],
  ])('%s rejects invalid input case %#', (name, input) => {
    expect(parse(name, input).success).toBe(false);
  });
});

describe('how ThreatConnect treats indicators and owners', () => {
  it('returns the indicator ThreatConnect answers when the value already exists in the owner', async () => {
    const existing = {
      data: { id: IND_ID, summary: 'bad.example.com', confidence: 41 },
      status: 'Success',
    };
    ok(existing);
    ok(existing);
    const input = { type: 'Host', value: 'bad.example.com', confidence: 41, owner: 'Elastic' };
    await expect(run('createIndicator', input)).resolves.toEqual(existing);
    await expect(run('createIndicator', input)).resolves.toEqual(existing);
    expect(mockClient.request).toHaveBeenCalledTimes(2);
    expect(mockClient.request.mock.calls[1][0].data).toEqual(
      mockClient.request.mock.calls[0][0].data
    );
  });

  it('leaves the active filter to ThreatConnect and passes a caller TQL on inactive indicators through', async () => {
    ok({ data: [] });
    await run('lookupIndicator', { value: 'old.example.com' });
    expect(sent().params.tql).toBe('summary EQ "old.example.com"');
    mockClient.request.mockReset();
    ok({ data: [] });
    await run('listIndicators', { tql: 'indicatorActive EQ false' });
    expect(sent().params.tql).toBe('(indicatorActive EQ false)');
  });

  it('passes the owner name as typed and throws the 401 ThreatConnect gives for an unknown owner', async () => {
    const error = httpError(401, {
      status: 'Error',
      message: 'ERROR (Unauthorized): not authorized',
    });
    mockClient.request.mockRejectedValueOnce(error);
    await expect(
      run('lookupIndicator', { value: 'x', owner: 'Elastic Organization' })
    ).rejects.toBe(error);
    expect(mockClient.request.mock.calls[0][0].params.owner).toBe('Elastic Organization');
    expect(error.message).toBe('lookupIndicator: 401 ERROR (Unauthorized): not authorized');
  });

  it('returns the tags ThreatConnect stores, not the tags that were sent', async () => {
    const stored = {
      data: { id: IND_ID, tags: { data: [{ name: 'Phishing' }] } },
      status: 'Success',
    };
    ok(stored);
    await expect(run('tagIndicator', { indicatorId: IND_ID, tags: ['phishing'] })).resolves.toEqual(
      stored
    );
  });
});
