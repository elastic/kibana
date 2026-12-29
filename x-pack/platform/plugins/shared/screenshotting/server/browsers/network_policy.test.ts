/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { allowRequest, allowResolvedAddress } from './network_policy';

describe('allowRequest', () => {
  it('allows requests when there are no rules', () => {
    expect(allowRequest('https://kibana.com/cool/route/bro', [])).toEqual(true);
  });

  it('denies requests when no rules match', () => {
    const url = 'https://not-kibana.com/cool/route/bro';
    const rules = [{ allow: true, host: 'kibana.com' }];

    expect(allowRequest(url, rules)).toEqual(false);
  });

  it('allows requests when a rule matches', () => {
    const url = 'https://kibana.com/cool/route/bro';
    const rules = [{ allow: true, host: 'kibana.com' }, { allow: false }];

    expect(allowRequest(url, rules)).toEqual(true);
  });

  it('denies requests when a rule matches', () => {
    const url = 'https://bad.com/cool/route/bro';
    const rules = [{ allow: false, host: 'bad.com' }, { allow: true }];

    expect(allowRequest(url, rules)).toEqual(false);
  });

  it('denies requests when a rule matches, when the url has a port', () => {
    const url = 'https://bad.com:80/cool/route/bro';
    const rules = [{ allow: false, host: 'bad.com' }, { allow: true }];

    expect(allowRequest(url, rules)).toEqual(false);
  });

  it('allows complex rules', () => {
    const url = 'https://kibana.com/cool/route/bro';
    const rules = [{ allow: true, host: 'kibana.com', protocol: 'https:' }, { allow: false }];

    expect(allowRequest(url, rules)).toEqual(true);
  });

  it('denies complex rules', () => {
    const url = 'http://bad.com/cool/route/bro';
    const rules = [{ allow: false, host: 'bad.com', protocol: 'http:' }, { allow: false }];

    expect(allowRequest(url, rules)).toEqual(false);
  });

  it('allows requests when a rule does not match exactly', () => {
    const url = 'https://kibana.com/cool/route/bro';
    const rules = [{ allow: false, host: 'kibana.com', protocol: 'http:' }, { allow: true }];

    expect(allowRequest(url, rules)).toEqual(true);
  });

  it('denies requests when a rule does not match exactly', () => {
    const url = 'http://kibana.com/cool/route/bro';
    const rules = [{ allow: true, host: 'kibana.com', protocol: 'https:' }, { allow: false }];

    expect(allowRequest(url, rules)).toEqual(false);
  });

  it('allows requests when a rule is defined later', () => {
    const url = 'https://kibana.com/cool/route/bro';
    const rules = [{ allow: true, host: 'kibana.com' }, { allow: false }];

    expect(allowRequest(url, rules)).toEqual(true);
  });

  it('denies requests when a rule is defined later', () => {
    const url = 'https://kibana.com/cool/route/bro';
    const rules = [{ allow: false, host: 'kibana.com' }, { allow: true }];

    expect(allowRequest(url, rules)).toEqual(false);
  });

  it('allows requests when hosts are specific', () => {
    const url = 'https://www.kibana.com/cool/route/bro';
    const rules = [{ allow: true, host: 'www.kibana.com' }, { allow: false }];

    expect(allowRequest(url, rules)).toEqual(true);
  });

  it('denies requests when hosts are specific', () => {
    const url = 'https://bad.kibana.com/cool/route/bro';
    const rules = [{ allow: true, host: 'www.kibana.com' }, { allow: false }];

    expect(allowRequest(url, rules)).toEqual(false);
  });

  it('denies requests when hosts are similar but not exact', () => {
    const url = 'https://bad-kibana.com/cool/route/bro';
    const rules = [{ allow: true, host: 'kibana.com' }, { allow: false }];

    expect(allowRequest(url, rules)).toEqual(false);
  });

  it('allows requests when hosts are not specific', () => {
    const url = 'https://www.kibana.com/cool/route/bro';
    const rules = [{ allow: true, host: 'kibana.com' }, { allow: false }];

    expect(allowRequest(url, rules)).toEqual(true);
  });

  it('denies requests when hosts are not specific', () => {
    const url = 'https://www.kibana.com/cool/route/bro';
    const rules = [{ allow: false, host: 'kibana.com' }, { allow: true }];

    expect(allowRequest(url, rules)).toEqual(false);
  });

  it('allows requests when hosts are allowed IP addresses', () => {
    const url = 'http://192.168.1.1/cool/route/bro';
    const rules = [{ allow: true, host: '192.168.1.1' }, { allow: false }];

    expect(allowRequest(url, rules)).toEqual(true);
  });

  it('denies requests when hosts are from blocked IP addresses', () => {
    const url = 'http://192.168.1.1/cool/route/bro';
    const rules = [{ allow: false, host: '192.168.1.1' }, { allow: true }];

    expect(allowRequest(url, rules)).toEqual(false);
  });

  it('allows requests when hosts are IP addresses that are not blocked', () => {
    const url = 'http://192.168.2.1/cool/route/bro';
    const rules = [{ allow: false, host: '192.168.1.1' }, { allow: true }];

    expect(allowRequest(url, rules)).toEqual(true);
  });

  it('denies requests when hosts are IP addresses not explicitly allowed', () => {
    const url = 'http://192.168.2.1/cool/route/bro';
    const rules = [{ allow: true, host: '192.168.1.1' }, { allow: false }];

    expect(allowRequest(url, rules)).toEqual(false);
  });

  describe('Common cases', () => {
    it('allows certain routes based upon protocol', () => {
      const rules = [
        { allow: true, host: 'kibana.com', protocol: 'http:' },
        { allow: true, protocol: 'https:' },
        { allow: false },
      ];

      expect(allowRequest('http://kibana.com/some/route', rules)).toEqual(true);
      expect(allowRequest('https://good.com/some/route', rules)).toEqual(true);
      expect(allowRequest('http://bad.com/some/route', rules)).toEqual(false);
    });

    it('allows blocking of certain IPs', () => {
      const rules = [{ allow: false, host: '169.254.0.0' }, { allow: true }];

      expect(allowRequest('http://kibana.com/some/route', rules)).toEqual(true);
      expect(allowRequest('http://bad.com/some/route', rules)).toEqual(true);
      expect(allowRequest('https://169.254.0.0/some/route', rules)).toEqual(false);
    });

    it('allows single host on https', () => {
      const rules = [{ allow: true, host: 'kibana.com', protocol: 'https:' }, { allow: false }];

      expect(allowRequest('http://kibana.com/some/route', rules)).toEqual(false);
      expect(allowRequest('http://bad.com/some/route', rules)).toEqual(false);
      expect(allowRequest('https://kibana.com/some/route', rules)).toEqual(true);
    });

    it('allows single protocol to http', () => {
      const rules = [{ allow: true, protocol: 'https:' }, { allow: false }];

      expect(allowRequest('http://kibana.com/some/route', rules)).toEqual(false);
      expect(allowRequest('http://bad.com/some/route', rules)).toEqual(false);
      expect(allowRequest('https://good.com/some/route', rules)).toEqual(true);
    });

    it('allows single domain', () => {
      const rules = [{ allow: true, host: 'kibana.com' }, { allow: false }];

      expect(allowRequest('http://kibana.com/some/route', rules)).toEqual(true);
      expect(allowRequest('http://www.kibana.com/some/route', rules)).toEqual(true);
      expect(allowRequest('https://www-kibana.com/some/route', rules)).toEqual(false);
    });

    it('can ban bad protocols', () => {
      const rules = [
        { allow: true, protocol: 'http:' },
        { allow: true, protocol: 'https:' },
        { allow: true, protocol: 'ws:' },
        { allow: true, protocol: 'wss:' },
        { allow: true, protocol: 'data:' },
        { allow: false },
      ];

      expect(allowRequest('http://kibana.com/some/route', rules)).toEqual(true);
      expect(allowRequest('https://www.kibana.com/some/route', rules)).toEqual(true);
      expect(allowRequest('file:///etc/passwd', rules)).toEqual(false);
    });

    it('can shoot you in the foot', () => {
      const rules = [{ allow: false }];

      expect(allowRequest('http://kibana.com/some/route', rules)).toEqual(false);
      expect(allowRequest('http://www.kibana.com/some/route', rules)).toEqual(false);
      expect(allowRequest('https://www-kibana.com/some/route', rules)).toEqual(false);
    });
  });
});

describe('allowResolvedAddress', () => {
  const rules = [
    { allow: false, host: '127.0.0.1' },
    { allow: false, host: '169.254.169.254' },
    { allow: true },
  ];

  it('denies an address that a host rule denies', () => {
    expect(allowResolvedAddress('127.0.0.1', ['http:'], rules)).toBe(false);
    expect(allowResolvedAddress('169.254.169.254', ['https:'], rules)).toBe(false);
  });

  it.each([
    '::ffff:127.0.0.1',
    '::FFFF:127.0.0.1',
    '::ffff:7f00:1',
    '0:0:0:0:0:ffff:7f00:1',
    '0000:0000:0000:0000:0000:ffff:7f00:0001',
  ])('denies %s, an IPv4-mapped IPv6 form of a denied address', (address) => {
    expect(allowResolvedAddress(address, ['http:'], rules)).toBe(false);
  });

  it('allows an IPv4-mapped IPv6 form of an address that is not denied', () => {
    expect(allowResolvedAddress('::ffff:5db8:d822', ['http:'], rules)).toBe(true);
  });

  it('matches an IPv6 rule host with any way of writing the address', () => {
    const ipv6Rules = [{ allow: false, host: '::1' }, { allow: true }];

    expect(allowResolvedAddress('::1', ['http:'], ipv6Rules)).toBe(false);
    expect(allowResolvedAddress('0:0:0:0:0:0:0:1', ['http:'], ipv6Rules)).toBe(false);
    expect(
      allowResolvedAddress(
        '::1',
        ['http:'],
        [{ allow: false, host: '0:0:0:0:0:0:0:1' }, { allow: true }]
      )
    ).toBe(false);
    expect(allowResolvedAddress('::2', ['http:'], ipv6Rules)).toBe(true);
  });

  it('applies an IPv4-mapped IPv6 rule host to the IPv4 address', () => {
    expect(
      allowResolvedAddress(
        '127.0.0.1',
        ['http:'],
        [{ allow: false, host: '::ffff:127.0.0.1' }, { allow: true }]
      )
    ).toBe(false);
  });

  it('denies a value that is not an IP address', () => {
    expect(allowResolvedAddress('localhost', ['http:'], rules)).toBe(false);
  });

  it('allows other addresses', () => {
    expect(allowResolvedAddress('93.184.216.34', ['http:'], rules)).toBe(true);
  });

  it('ignores rules without a host, so an allowed name is not denied by a catch-all rule', () => {
    expect(
      allowResolvedAddress(
        '10.0.0.5',
        ['https:'],
        [{ allow: true, host: 'kibana.test' }, { allow: false }]
      )
    ).toBe(true);
  });

  it('lets the first matching host rule decide', () => {
    const ordered = [
      { allow: true, host: '10.0.0.5' },
      { allow: false, host: '10.0.0.5' },
    ];

    expect(allowResolvedAddress('10.0.0.5', ['https:'], ordered)).toBe(true);
  });

  describe('with protocol rules', () => {
    const httpsOnly = [
      { allow: true, host: '10.0.0.5', protocol: 'https:' },
      { allow: false, host: '10.0.0.5' },
      { allow: true },
    ];

    it('applies a host rule only to its protocol', () => {
      expect(allowResolvedAddress('10.0.0.5', ['https:'], httpsOnly)).toBe(true);
      expect(allowResolvedAddress('10.0.0.5', ['http:'], httpsOnly)).toBe(false);
    });

    it('denies the address when the rules disagree across the protocols it could be', () => {
      expect(allowResolvedAddress('10.0.0.5', ['https:', 'wss:', 'ws:'], httpsOnly)).toBe(false);
    });

    it('does not let a protocol without a host rule override a denial for another protocol', () => {
      const httpsDenied = [{ allow: false, host: '10.0.0.5', protocol: 'https:' }, { allow: true }];

      expect(allowResolvedAddress('10.0.0.5', ['wss:', 'ws:'], httpsDenied)).toBe(true);
      expect(allowResolvedAddress('10.0.0.5', ['https:', 'wss:', 'ws:'], httpsDenied)).toBe(false);
    });

    it('allows the address when it is allowed for every protocol it could be', () => {
      const tunnels = [
        { allow: true, host: '10.0.0.5', protocol: 'https:' },
        { allow: true, host: '10.0.0.5', protocol: 'wss:' },
        { allow: true, host: '10.0.0.5', protocol: 'ws:' },
        { allow: false, host: '10.0.0.5' },
      ];

      expect(allowResolvedAddress('10.0.0.5', ['https:', 'wss:', 'ws:'], tunnels)).toBe(true);
      expect(allowResolvedAddress('10.0.0.5', ['http:'], tunnels)).toBe(false);
    });
  });
});
