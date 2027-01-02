/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { X509Certificate, createHash, verify } from 'crypto';
import { readFileSync } from 'fs';
import { resolve } from 'path';

import { HTTPAuthorizationHeader } from '../authentication';
import { createUiamAssertionSigner } from './assertion_signer';

const readFixture = (name: string) =>
  readFileSync(resolve(__dirname, '__fixtures__', name), 'utf8');

const rsaCertificate = readFixture('rsa_eident.crt');
const rsaKey = readFixture('rsa_eident.key');
const ecCertificate = readFixture('ec_spiffe.crt');
const ecKey = readFixture('ec_spiffe.key');

const EIDENT_SUBJECT =
  'EIDENT.abcdef12345678901234567890123456.project.elasticsearch.type.org1234567890.organization';
const SPIFFE_SUBJECT = 'spiffe://kibana.elastic.co';
const NOW = Date.parse('2027-01-01T00:00:00Z');
const LIFETIME_SECONDS = { apiKey: 5 * 60, token: 30 };

const bearerCredential = new HTTPAuthorizationHeader('Bearer', 'essu_access_token');
const apiKeyCredential = new HTTPAuthorizationHeader('ApiKey', 'essu_api_key');

const decodeAssertion = (headerValue: string) => {
  expect(headerValue.startsWith('Assertion ')).toBe(true);
  const jwt = headerValue.slice('Assertion '.length);
  const [header, payload, signature] = jwt.split('.');
  return {
    signingInput: `${header}.${payload}`,
    header: JSON.parse(Buffer.from(header, 'base64url').toString('utf8')),
    payload: JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')),
    signature: Buffer.from(signature, 'base64url'),
  };
};

const expectedAth = (credential: string) =>
  createHash('sha256').update(credential).digest('base64url');

describe('createUiamAssertionSigner', () => {
  describe('with an RSA key', () => {
    const signer = createUiamAssertionSigner({
      certificate: rsaCertificate,
      key: rsaKey,
      lifetimeSeconds: LIFETIME_SECONDS,
      now: () => NOW,
    });

    it('issues an RS256 provenance assertion with the full certificate chain', () => {
      const { header } = decodeAssertion(signer.sign(bearerCredential));

      const chain = rsaCertificate
        .match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g)!
        .map((pem) => new X509Certificate(pem).raw.toString('base64'));
      expect(chain).toHaveLength(2);
      expect(header).toEqual({ alg: 'RS256', typ: 'uiam-provenance+jwt', x5c: chain });
    });

    it('reads the certificate chain when other text surrounds the certificates', () => {
      const [leaf, issuer] = rsaCertificate.match(
        /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g
      )!;
      const annotated = createUiamAssertionSigner({
        certificate: `subject=leaf\n${leaf}\nsubject=issuer\n${issuer}\ntrailing text\n`,
        key: rsaKey,
        lifetimeSeconds: LIFETIME_SECONDS,
        now: () => NOW,
      });

      expect(decodeAssertion(annotated.sign(bearerCredential)).header).toEqual(
        decodeAssertion(signer.sign(bearerCredential)).header
      );
    });

    it('uses the eident DNS SAN verbatim as the subject', () => {
      expect(signer.subject).toBe(EIDENT_SUBJECT);
    });

    it('issues the expected claims', () => {
      const { payload } = decodeAssertion(signer.sign(bearerCredential));

      expect(payload).toEqual({
        sub: EIDENT_SUBJECT,
        aud: 'spiffe://uiam.elastic.co',
        iat: NOW / 1000,
        exp: NOW / 1000 + 30,
        ath: expectedAth('essu_access_token'),
      });
    });

    it('binds the assertion to the bare credential, whatever its scheme', () => {
      expect(decodeAssertion(signer.sign(apiKeyCredential)).payload.ath).toBe(
        expectedAth('essu_api_key')
      );
    });

    it.each([
      ['a bearer token', bearerCredential, 30],
      ['an API key', apiKeyCredential, 5 * 60],
      ['an API key in another letter case', new HTTPAuthorizationHeader('apikey', 'essu_key'), 300],
      ['any other scheme', new HTTPAuthorizationHeader('Basic', 'essu_other'), 30],
    ])(
      'issues an assertion for %s that lives the expected time',
      (_label, credential, lifetime) => {
        const { payload } = decodeAssertion(signer.sign(credential));
        expect(payload.exp - payload.iat).toBe(lifetime);
      }
    );

    it('produces a signature that verifies with the leaf certificate', () => {
      const { signingInput, signature } = decodeAssertion(signer.sign(bearerCredential));
      const [leafPem] = rsaCertificate.match(
        /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g
      )!;

      expect(
        verify(
          'sha256',
          Buffer.from(signingInput),
          new X509Certificate(leafPem).publicKey,
          signature
        )
      ).toBe(true);
    });

    it('refuses to sign once the certificate has expired', () => {
      const expiredSigner = createUiamAssertionSigner({
        certificate: rsaCertificate,
        key: rsaKey,
        lifetimeSeconds: LIFETIME_SECONDS,
        now: () => Date.parse('2100-01-01T00:00:00Z'),
      });

      expect(() => expiredSigner.sign(bearerCredential)).toThrow(/the certificate expired at/);
    });
  });

  describe('with configured lifetimes', () => {
    it.each([
      ['an API key', { apiKey: 120, token: 30 }, apiKeyCredential, 120],
      ['a token', { apiKey: 300, token: 10 }, bearerCredential, 10],
      [
        'a token when the lifetime is not a whole second',
        { apiKey: 300, token: 10.9 },
        bearerCredential,
        10,
      ],
    ])(
      'issues an assertion for %s that lives the expected time',
      (_label, lifetimeSeconds, credential, lifetime) => {
        const signer = createUiamAssertionSigner({
          certificate: rsaCertificate,
          key: rsaKey,
          lifetimeSeconds,
          now: () => NOW,
        });

        const { payload } = decodeAssertion(signer.sign(credential));
        expect(payload.exp - payload.iat).toBe(lifetime);
      }
    );

    it('reuses an assertion for two thirds of the configured lifetime', () => {
      let currentTime = NOW;
      const signer = createUiamAssertionSigner({
        certificate: rsaCertificate,
        key: rsaKey,
        lifetimeSeconds: { apiKey: 90, token: 30 },
        now: () => currentTime,
      });
      const assertion = signer.sign(apiKeyCredential);

      currentTime = NOW + 59_999;
      expect(signer.sign(apiKeyCredential)).toBe(assertion);

      currentTime = NOW + 60_000;
      expect(signer.sign(apiKeyCredential)).not.toBe(assertion);
    });
  });

  describe('with a P-256 key', () => {
    const signer = createUiamAssertionSigner({
      certificate: ecCertificate,
      key: ecKey,
      lifetimeSeconds: LIFETIME_SECONDS,
      now: () => NOW,
    });

    it('prefers the SPIFFE URI SAN over the eident DNS SAN', () => {
      expect(signer.subject).toBe(SPIFFE_SUBJECT);
      expect(decodeAssertion(signer.sign(bearerCredential)).payload.sub).toBe(SPIFFE_SUBJECT);
    });

    it('issues an ES256 assertion with a raw 64-byte signature', () => {
      const { header, signingInput, signature } = decodeAssertion(signer.sign(bearerCredential));

      expect(header.alg).toBe('ES256');
      expect(signature).toHaveLength(64);
      expect(
        verify(
          'sha256',
          Buffer.from(signingInput),
          { key: new X509Certificate(ecCertificate).publicKey, dsaEncoding: 'ieee-p1363' },
          signature
        )
      ).toBe(true);
    });
  });

  describe('assertion reuse', () => {
    let currentTime: number;
    let signer: ReturnType<typeof createUiamAssertionSigner>;

    beforeEach(() => {
      currentTime = NOW;
      signer = createUiamAssertionSigner({
        certificate: rsaCertificate,
        key: rsaKey,
        lifetimeSeconds: LIFETIME_SECONDS,
        now: () => currentTime,
      });
    });

    it('reuses the assertion of a credential for two thirds of its lifetime', () => {
      const assertion = signer.sign(bearerCredential);

      currentTime = NOW + 19_999;
      expect(signer.sign(bearerCredential)).toBe(assertion);
      expect(decodeAssertion(assertion).payload.iat).toBe(NOW / 1000);
    });

    it('signs a new assertion once two thirds of the lifetime have passed', () => {
      const assertion = signer.sign(bearerCredential);

      currentTime = NOW + 20_000;
      const renewed = signer.sign(bearerCredential);
      expect(renewed).not.toBe(assertion);
      expect(decodeAssertion(renewed).payload).toEqual(
        expect.objectContaining({ iat: NOW / 1000 + 20, exp: NOW / 1000 + 50 })
      );

      currentTime = NOW + 39_999;
      expect(signer.sign(bearerCredential)).toBe(renewed);
    });

    it('reuses the assertion of an API key for two thirds of its longer lifetime', () => {
      const assertion = signer.sign(apiKeyCredential);

      currentTime = NOW + 199_999;
      expect(signer.sign(apiKeyCredential)).toBe(assertion);

      currentTime = NOW + 200_000;
      const renewed = signer.sign(apiKeyCredential);
      expect(renewed).not.toBe(assertion);
      expect(decodeAssertion(renewed).payload).toEqual(
        expect.objectContaining({ iat: NOW / 1000 + 200, exp: NOW / 1000 + 500 })
      );
    });

    it('never reuses the assertion of the same credential under another scheme', () => {
      const apiKeyAssertion = signer.sign(new HTTPAuthorizationHeader('ApiKey', 'essu_shared'));
      const bearerAssertion = signer.sign(new HTTPAuthorizationHeader('Bearer', 'essu_shared'));

      expect(bearerAssertion).not.toBe(apiKeyAssertion);
      const { payload } = decodeAssertion(bearerAssertion);
      expect(payload.exp - payload.iat).toBe(30);
    });

    it('never reuses the assertion of another credential', () => {
      const assertion = signer.sign(bearerCredential);
      const otherAssertion = signer.sign(new HTTPAuthorizationHeader('Bearer', 'essu_other'));

      expect(otherAssertion).not.toBe(assertion);
      expect(decodeAssertion(otherAssertion).payload.ath).toBe(expectedAth('essu_other'));
      expect(signer.sign(bearerCredential)).toBe(assertion);
    });

    it('signs a new assertion when the clock moved back', () => {
      const assertion = signer.sign(bearerCredential);

      currentTime = NOW - 5_000;
      const renewed = signer.sign(bearerCredential);
      expect(renewed).not.toBe(assertion);
      expect(decodeAssertion(renewed).payload.iat).toBe(NOW / 1000 - 5);
    });

    it('refuses to return a reusable assertion once the certificate has expired', () => {
      const expiresAt = new Date(new X509Certificate(rsaCertificate).validTo).getTime();
      currentTime = expiresAt - 1_000;
      signer.sign(bearerCredential);

      currentTime = expiresAt;
      expect(() => signer.sign(bearerCredential)).toThrow(/the certificate expired at/);
    });
  });

  describe('validation', () => {
    it('rejects input without certificates', () => {
      expect(() =>
        createUiamAssertionSigner({
          certificate: '',
          key: rsaKey,
          lifetimeSeconds: LIFETIME_SECONDS,
        })
      ).toThrow(/contains no certificates/);
    });

    it('rejects a certificate that has no end marker', () => {
      expect(() =>
        createUiamAssertionSigner({
          certificate: rsaCertificate.replaceAll('-----END CERTIFICATE-----', ''),
          key: rsaKey,
          lifetimeSeconds: LIFETIME_SECONDS,
        })
      ).toThrow(/contains no certificates/);
    });

    it('rejects a key that does not match the certificate', () => {
      expect(() =>
        createUiamAssertionSigner({
          certificate: rsaCertificate,
          key: readFixture('rsa_no_identity.key'),
          lifetimeSeconds: LIFETIME_SECONDS,
        })
      ).toThrow(/does not match the certificate/);
    });

    it('rejects unsupported curves', () => {
      expect(() =>
        createUiamAssertionSigner({
          certificate: readFixture('ec_p384.crt'),
          key: readFixture('ec_p384.key'),
          lifetimeSeconds: LIFETIME_SECONDS,
        })
      ).toThrow(/unsupported key type \[ec\/secp384r1\]/);
    });

    it('rejects a certificate without a SPIFFE or eident identity', () => {
      expect(() =>
        createUiamAssertionSigner({
          certificate: readFixture('rsa_no_identity.crt'),
          key: readFixture('rsa_no_identity.key'),
          lifetimeSeconds: LIFETIME_SECONDS,
        })
      ).toThrow(/neither a SPIFFE URI SAN nor an eident DNS SAN/);
    });
  });

  describe('#isOwnAssertion', () => {
    const signer = createUiamAssertionSigner({
      certificate: rsaCertificate,
      key: rsaKey,
      lifetimeSeconds: LIFETIME_SECONDS,
      now: () => NOW,
    });

    it('recognizes its own assertions', () => {
      expect(signer.isOwnAssertion(signer.sign(bearerCredential))).toBe(true);
    });

    it('recognizes its own expired assertions', () => {
      const pastSigner = createUiamAssertionSigner({
        certificate: rsaCertificate,
        key: rsaKey,
        lifetimeSeconds: LIFETIME_SECONDS,
        now: () => NOW - 60 * 60 * 1000,
      });

      expect(signer.isOwnAssertion(pastSigner.sign(bearerCredential))).toBe(true);
    });

    it('rejects assertions signed with another key', () => {
      const otherSigner = createUiamAssertionSigner({
        certificate: ecCertificate,
        key: ecKey,
        lifetimeSeconds: LIFETIME_SECONDS,
        now: () => NOW,
      });

      expect(signer.isOwnAssertion(otherSigner.sign(bearerCredential))).toBe(false);
    });

    it('rejects tampered assertions', () => {
      const [prefix, jwt] = signer.sign(bearerCredential).split(' ');
      const [header, payload, signature] = jwt.split('.');
      const tamperedPayload = Buffer.from(
        JSON.stringify({
          ...JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')),
          ath: expectedAth('essu_other'),
        })
      ).toString('base64url');

      expect(signer.isOwnAssertion(`${prefix} ${header}.${tamperedPayload}.${signature}`)).toBe(
        false
      );
    });

    it.each([
      ['a shared secret', 'some-shared-secret'],
      ['an empty value', ''],
      ['a malformed assertion', 'Assertion not-a-jwt'],
      ['a lowercase scheme', signer.sign(bearerCredential).replace('Assertion', 'assertion')],
      ['garbage parts', 'Assertion a.b.c'],
    ])('rejects %s', (_, value) => {
      expect(signer.isOwnAssertion(value)).toBe(false);
    });
  });
});
