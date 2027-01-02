/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { CrowdSecSecurityEngine } from './crowdsec_security_engine';

describeInputFormats(CrowdSecSecurityEngine, [
  {
    field: 'ip',
    actions: ['getIpBlockStatus', 'checkAllowlist', 'unblockIp'],
    accepts: ['192.0.2.10', '198.51.100.0/24', '2001:db8::1', '2001:db8::/32', '0.0.0.0/0'],
    rejects: ['example.com', '999.1.1.1', '192.0.2.20 ', ''],
  },
  {
    field: 'ip',
    actions: ['blockIp'],
    accepts: ['192.0.2.10', '198.51.100.0/24', '2001:db8::1', '2001:db8::/32'],
    rejects: ['example.com', '192.0.2.20 ', '0.0.0.0/0', '::/0', '0.0.0.0', '::'],
  },
  {
    field: 'source',
    accepts: ['10.5.0.1', '10.5.0.0/16', '2001:db8::1'],
    rejects: ['example.com', 'crowdsecurity/community-blocklist'],
  },
  ...['since', 'until'].map((field) => ({
    field,
    accepts: ['30m', '24h', '7d'],
    rejects: ['2026-12-27T00:00:00Z', 'abc', '-1h', '24'],
  })),
]);
