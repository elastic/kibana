/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { normalizePem } from './pem_ca_tls_helpers';

const BODY = 'A'.repeat(64) + 'B'.repeat(64) + 'C'.repeat(20);
const PEM = [
  '-----BEGIN CERTIFICATE-----',
  'A'.repeat(64),
  'B'.repeat(64),
  'C'.repeat(20),
  '-----END CERTIFICATE-----',
].join('\n');

describe('normalizePem', () => {
  it('keeps a valid multi-line PEM unchanged', () => {
    expect(normalizePem(PEM)).toBe(PEM);
  });

  it('restores the line breaks of a PEM pasted into a single-line input', () => {
    expect(normalizePem(`-----BEGIN CERTIFICATE-----${BODY}-----END CERTIFICATE-----`)).toBe(PEM);
  });

  it('restores a PEM whose line breaks became spaces or CRLF', () => {
    expect(normalizePem(PEM.replace(/\n/g, ' '))).toBe(PEM);
    expect(normalizePem(PEM.replace(/\n/g, '\r\n'))).toBe(PEM);
  });

  it('normalizes every block of a chain', () => {
    const chain = `${PEM}\n${PEM}`;
    expect(normalizePem(chain.replace(/\n/g, ''))).toBe(chain);
  });

  it('leaves text without a PEM block unchanged', () => {
    expect(normalizePem('not a certificate')).toBe('not a certificate');
  });
});
