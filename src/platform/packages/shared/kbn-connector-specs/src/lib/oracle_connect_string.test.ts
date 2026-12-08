/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  buildOracleConnectString,
  formatHost,
  isSingleHost,
  isValidServiceName,
  isValidSid,
  MAX_HOST_LENGTH,
  MAX_SERVICE_NAME_LENGTH,
  MAX_SID_LENGTH,
  OracleConnectStringError,
  type OracleConnectStringOptions,
} from './oracle_connect_string';

const options = (
  overrides: Partial<OracleConnectStringOptions> = {}
): OracleConnectStringOptions => ({
  host: 'db.example.com',
  port: 1521,
  useTls: true,
  database: { type: 'serviceName', serviceName: 'ORCLPDB1' },
  ...overrides,
});

describe('isSingleHost', () => {
  it.each(['db.example.com', 'db_1', '10.0.0.1', '2001:db8::1', 'a'.repeat(MAX_HOST_LENGTH)])(
    'accepts %s',
    (host) => {
      expect(isSingleHost(host)).toBe(true);
    }
  );

  it.each([
    '',
    'a,b',
    'a b',
    'tcps://db.example.com',
    'db.example.com:1521',
    'db.example.com/svc',
    'db.example.com?x=1',
    'db)(ADDRESS=(HOST=evil',
    '[2001:db8::1]',
    'a'.repeat(MAX_HOST_LENGTH + 1),
  ])('rejects %s', (host) => {
    expect(isSingleHost(host)).toBe(false);
  });
});

describe('isValidSid', () => {
  it.each(['ORCL', 'XE', 'orcl1', 'A_b$c#1', 'A'.repeat(MAX_SID_LENGTH)])('accepts %s', (sid) => {
    expect(isValidSid(sid)).toBe(true);
  });

  it.each([
    '',
    '1ORCL',
    '_ORCL',
    'OR CL',
    'ORCL)(ADDRESS=(HOST=evil)',
    'a=b',
    'a,b',
    'ORCL\n',
    'A'.repeat(MAX_SID_LENGTH + 1),
  ])('rejects %j', (sid) => {
    expect(isValidSid(sid)).toBe(false);
  });
});

describe('isValidServiceName', () => {
  it.each(['ORCLPDB1', 'orcl.example.com', 'a-b_c', 'A'.repeat(MAX_SERVICE_NAME_LENGTH)])(
    'accepts %s',
    (name) => {
      expect(isValidServiceName(name)).toBe(true);
    }
  );

  it.each(['', 'a b', 'a/b', 'a?b', 'a)(b', 'a=b', 'A'.repeat(MAX_SERVICE_NAME_LENGTH + 1)])(
    'rejects %j',
    (name) => {
      expect(isValidServiceName(name)).toBe(false);
    }
  );
});

describe('formatHost', () => {
  it('brackets an IPv6 literal only', () => {
    expect(formatHost('2001:db8::1')).toBe('[2001:db8::1]');
    expect(formatHost('db.example.com')).toBe('db.example.com');
    expect(formatHost('10.0.0.1')).toBe('10.0.0.1');
  });
});

describe('buildOracleConnectString', () => {
  describe('service name', () => {
    it('builds an Easy Connect string over TCPS', () => {
      expect(buildOracleConnectString(options())).toBe('tcps://db.example.com:1521/ORCLPDB1');
    });

    it('uses tcp when TLS is off', () => {
      expect(buildOracleConnectString(options({ useTls: false }))).toBe(
        'tcp://db.example.com:1521/ORCLPDB1'
      );
    });

    it('brackets an IPv6 host', () => {
      expect(buildOracleConnectString(options({ host: '2001:db8::1', port: 1522 }))).toBe(
        'tcps://[2001:db8::1]:1522/ORCLPDB1'
      );
    });
  });

  describe('SID', () => {
    const sid = (value: string) => options({ database: { type: 'sid', sid: value } });

    it('builds a connect descriptor over TCPS', () => {
      expect(buildOracleConnectString(sid('ORCL'))).toBe(
        '(DESCRIPTION=(ADDRESS=(PROTOCOL=tcps)(HOST=db.example.com)(PORT=1521))(CONNECT_DATA=(SID=ORCL)))'
      );
    });

    it('uses tcp when TLS is off', () => {
      expect(buildOracleConnectString({ ...sid('ORCL'), useTls: false })).toBe(
        '(DESCRIPTION=(ADDRESS=(PROTOCOL=tcp)(HOST=db.example.com)(PORT=1521))(CONNECT_DATA=(SID=ORCL)))'
      );
    });

    it('leaves an IPv6 host unbracketed inside the descriptor', () => {
      expect(buildOracleConnectString({ ...sid('ORCL'), host: '2001:db8::1' })).toContain(
        '(HOST=2001:db8::1)'
      );
    });
  });

  describe('values that could add a second address', () => {
    it.each([
      ['host with a descriptor section', options({ host: 'a)(ADDRESS=(HOST=evil' })],
      ['host list', options({ host: 'a,b' })],
      ['host with a path', options({ host: 'a/b' })],
      ['empty host', options({ host: '' })],
      ['port not an integer', options({ port: 1521.5 })],
      ['port zero', options({ port: 0 })],
      ['port too large', options({ port: 65536 })],
      ['port NaN', options({ port: NaN })],
      ['port as a string', options({ port: '1521)(ADDRESS=(HOST=evil' as unknown as number })],
      [
        'SID with a descriptor section',
        options({ database: { type: 'sid', sid: 'X)(ADDRESS=(HOST=evil)' } }),
      ],
      ['SID with ADDRESS_LIST', options({ database: { type: 'sid', sid: 'ADDRESS_LIST=a' } })],
      ['empty SID', options({ database: { type: 'sid', sid: '' } })],
      [
        'service name with a path',
        options({ database: { type: 'serviceName', serviceName: 'a/b?c' } }),
      ],
      ['no database', options({ database: undefined })],
    ])('refuses %s with a user-fixable error', (_label, bad) => {
      expect(() => buildOracleConnectString(bad)).toThrow(OracleConnectStringError);
    });
  });
});
