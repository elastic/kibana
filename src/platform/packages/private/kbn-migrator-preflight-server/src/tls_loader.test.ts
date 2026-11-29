/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import forge from 'node-forge';
import { loadTlsOptions } from './tls_loader';

const generateSelfSignedCertAndKey = () => {
  const keys = forge.pki.rsa.generateKeyPair(1024);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date(Date.now() + 86_400_000);
  const attrs = [{ name: 'commonName', value: 'localhost' }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(keys.privateKey);
  return { cert, privateKey: keys.privateKey };
};

describe('loadTlsOptions', () => {
  const tempDirs: string[] = [];
  const createTempDir = () => {
    const dir = mkdtempSync(join(tmpdir(), 'kbn-preflight-tls-'));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    tempDirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
  });

  it('defaults to full verification when ssl config is absent', async () => {
    expect(await loadTlsOptions(undefined)).toEqual({
      ok: true,
      tls: { rejectUnauthorized: true },
    });
  });

  it('supports verificationMode none, certificate, and full', async () => {
    const none = await loadTlsOptions({ verificationMode: 'none' });
    expect(none).toEqual({ ok: true, tls: { rejectUnauthorized: false } });

    const certOnly = await loadTlsOptions({ verificationMode: 'certificate' });
    expect(certOnly.ok).toBe(true);
    if (certOnly.ok) {
      expect(certOnly.tls.rejectUnauthorized).toBe(true);
      expect(typeof certOnly.tls.checkServerIdentity).toBe('function');
    }

    const invalid = await loadTlsOptions({ verificationMode: 'invalid' });
    expect(invalid).toMatchObject({ ok: false, reason: 'tls_load_error' });
  });

  it('loads PEM certificate, key, passphrase, and single or multiple CA files', async () => {
    const dir = createTempDir();
    const keyPath = join(dir, 'client.key');
    const certPath = join(dir, 'client.crt');
    const ca1Path = join(dir, 'ca1.crt');
    const ca2Path = join(dir, 'ca2.crt');

    writeFileSync(keyPath, 'PEM-KEY-CONTENT', 'utf8');
    writeFileSync(certPath, 'PEM-CERT-CONTENT', 'utf8');
    writeFileSync(ca1Path, 'CA-1-CONTENT', 'utf8');
    writeFileSync(ca2Path, 'CA-2-CONTENT', 'utf8');

    const result = await loadTlsOptions({
      key: keyPath,
      certificate: certPath,
      keyPassphrase: 'secret',
      certificateAuthorities: [ca1Path, ca2Path],
    });

    expect(result).toEqual({
      ok: true,
      tls: {
        rejectUnauthorized: true,
        key: 'PEM-KEY-CONTENT',
        cert: 'PEM-CERT-CONTENT',
        passphrase: 'secret',
        ca: ['CA-1-CONTENT', 'CA-2-CONTENT'],
      },
    });

    const singleCa = await loadTlsOptions({ certificateAuthorities: ca1Path });
    expect(singleCa).toEqual({
      ok: true,
      tls: { rejectUnauthorized: true, ca: ['CA-1-CONTENT'] },
    });
  });

  it('rejects mutually exclusive key/certificate with keystore.path', async () => {
    expect(
      await loadTlsOptions({
        key: '/tmp/a.key',
        keystore: { path: '/tmp/store.p12' },
      })
    ).toMatchObject({ ok: false, reason: 'tls_load_error' });

    expect(
      await loadTlsOptions({
        certificate: '/tmp/a.crt',
        keystore: { path: '/tmp/store.p12' },
      })
    ).toMatchObject({ ok: false, reason: 'tls_load_error' });
  });

  it('loads PKCS#12 keystore and truststore and concatenates PEM CAs', async () => {
    const dir = createTempDir();
    const { cert, privateKey } = generateSelfSignedCertAndKey();
    const caPair = generateSelfSignedCertAndKey();

    const keystoreAsn1 = forge.pkcs12.toPkcs12Asn1(privateKey, [cert, caPair.cert], 'p12pass');
    const keystorePath = join(dir, 'client.p12');
    writeFileSync(keystorePath, Buffer.from(forge.asn1.toDer(keystoreAsn1).getBytes(), 'binary'));

    const truststoreAsn1 = forge.pkcs12.toPkcs12Asn1(null, [caPair.cert], 'trustpass');
    const truststorePath = join(dir, 'trust.p12');
    writeFileSync(
      truststorePath,
      Buffer.from(forge.asn1.toDer(truststoreAsn1).getBytes(), 'binary')
    );

    const extraCaPath = join(dir, 'extra-ca.pem');
    writeFileSync(extraCaPath, 'EXTRA-PEM-CA', 'utf8');

    const result = await loadTlsOptions({
      keystore: { path: keystorePath, password: 'p12pass' },
      truststore: { path: truststorePath, password: 'trustpass' },
      certificateAuthorities: extraCaPath,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(String(result.tls.key)).toContain('BEGIN RSA PRIVATE KEY');
    expect(String(result.tls.cert)).toContain('BEGIN CERTIFICATE');
    expect(Array.isArray(result.tls.ca)).toBe(true);
    expect((result.tls.ca as string[]).at(-1)).toBe('EXTRA-PEM-CA');
    expect((result.tls.ca as string[]).length).toBeGreaterThanOrEqual(2);
  });

  it('fails closed when PKCS#12 keystore lacks private key', async () => {
    const dir = createTempDir();
    const { cert } = generateSelfSignedCertAndKey();
    const certOnlyAsn1 = forge.pkcs12.toPkcs12Asn1(null, [cert], 'pass');
    const keystorePath = join(dir, 'cert-only.p12');
    writeFileSync(keystorePath, Buffer.from(forge.asn1.toDer(certOnlyAsn1).getBytes(), 'binary'));

    const result = await loadTlsOptions({
      keystore: { path: keystorePath, password: 'pass' },
    });

    expect(result).toMatchObject({ ok: false, reason: 'tls_load_error' });
  });
});
