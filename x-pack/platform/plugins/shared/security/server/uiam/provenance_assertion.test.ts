/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { execFileSync } from 'child_process';
import { createHash, createPrivateKey, createVerify, X509Certificate } from 'crypto';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import {
  loadProvenanceKeyPair,
  provenanceAssertionHeader,
  ProvenanceAssertionSigner,
} from './provenance_assertion';

const CREDENTIAL = 'essu_session_token';

describe('ProvenanceAssertionSigner', () => {
  let directory: string;

  beforeAll(() => {
    directory = mkdtempSync(join(tmpdir(), 'provenance-assertion-'));
    const keyPath = join(directory, 'tls.key');
    const certPath = join(directory, 'tls.crt');
    execFileSync('openssl', ['genpkey', '-algorithm', 'RSA', '-pkeyopt', 'rsa_keygen_bits:2048', '-out', keyPath]);
    execFileSync('openssl', [
      'req',
      '-new',
      '-x509',
      '-key',
      keyPath,
      '-out',
      certPath,
      '-days',
      '1',
      '-subj',
      '/CN=kibana',
      '-addext',
      'subjectAltName=URI:spiffe://uiam.elastic.co/ns/project/sa/kibana',
    ]);
  });

  afterAll(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it('signs the bare session token and prefixes the header with Assertion', () => {
    const { key, chain } = loadProvenanceKeyPair(
      join(directory, 'tls.crt'),
      join(directory, 'tls.key')
    );
    const now = new Date('2026-12-15T12:00:00.000Z');
    const signer = new ProvenanceAssertionSigner({ key, chain, now: () => now });
    const jwt = signer.sign(CREDENTIAL);
    const headerValue = provenanceAssertionHeader(jwt);

    expect(headerValue.startsWith('Assertion ')).toBe(true);
    expect(headerValue).not.toContain(CREDENTIAL);

    const [encodedHeader, encodedClaims, encodedSignature] = jwt.split('.');
    const header = JSON.parse(Buffer.from(encodedHeader!, 'base64url').toString('utf8'));
    const claims = JSON.parse(Buffer.from(encodedClaims!, 'base64url').toString('utf8'));

    expect(header).toEqual({
      alg: 'RS256',
      typ: 'uiam-provenance+jwt',
      x5c: [chain[0]!.raw.toString('base64')],
    });
    expect(claims).toEqual({
      ath: createHash('sha256').update(CREDENTIAL).digest('base64url'),
      aud: 'spiffe://uiam.elastic.co',
      exp: Math.floor(now.getTime() / 1000) + 30,
      iat: Math.floor(now.getTime() / 1000),
      sub: 'spiffe://uiam.elastic.co/ns/project/sa/kibana',
    });
    expect(claims.ath).not.toBe(
      createHash('sha256').update(`Bearer ${CREDENTIAL}`).digest('base64url')
    );

    const certificate = new X509Certificate(readFileSync(join(directory, 'tls.crt')));
    const verified = createVerify('RSA-SHA256')
      .update(`${encodedHeader}.${encodedClaims}`)
      .verify(certificate.publicKey, Buffer.from(encodedSignature!, 'base64url'));
    expect(verified).toBe(true);
    expect(createPrivateKey(readFileSync(join(directory, 'tls.key'))).asymmetricKeyType).toBe(
      'rsa'
    );
  });

  it('uses the EIDENT name from the Kibana UIAM certificate as the subject', () => {
    const keyPath = join(directory, 'eident.key');
    const certPath = join(directory, 'eident.crt');
    const eident =
      'EIDENT.abcdef12345678901234567890123456.project.elasticsearch.type.org1234567890.organization';
    execFileSync('openssl', ['genpkey', '-algorithm', 'RSA', '-pkeyopt', 'rsa_keygen_bits:2048', '-out', keyPath]);
    execFileSync('openssl', [
      'req',
      '-new',
      '-x509',
      '-key',
      keyPath,
      '-out',
      certPath,
      '-days',
      '1',
      '-subj',
      '/CN=kibana',
      '-addext',
      `subjectAltName=DNS:${eident}`,
    ]);

    const { key, chain } = loadProvenanceKeyPair(certPath, keyPath);
    const jwt = new ProvenanceAssertionSigner({ key, chain }).sign(CREDENTIAL);
    const claims = JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString('utf8'));
    expect(claims.sub).toBe(eident);
  });

  it('rejects a certificate with no SPIFFE or eident name', () => {
    const keyPath = join(directory, 'plain.key');
    const certPath = join(directory, 'plain.crt');
    execFileSync('openssl', ['genpkey', '-algorithm', 'RSA', '-pkeyopt', 'rsa_keygen_bits:2048', '-out', keyPath]);
    execFileSync('openssl', [
      'req',
      '-new',
      '-x509',
      '-key',
      keyPath,
      '-out',
      certPath,
      '-days',
      '1',
      '-subj',
      '/CN=kibana',
    ]);
    const { key, chain } = loadProvenanceKeyPair(certPath, keyPath);
    expect(() => new ProvenanceAssertionSigner({ key, chain })).toThrow(
      'no SPIFFE URI SAN and no eident DNS SAN'
    );
  });
});
