/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { spawn } from 'child_process';
import { createCipheriv, pbkdf2Sync, randomBytes } from 'crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import http from 'http';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import forge from 'node-forge';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(THIS_DIR, '../../../../../../..');
export const BENCH_IMAGE_TAG = 'kbn-migrator-preflight-bench:local';
export const MOCK_FULL_KIBANA_PREFIX = '__MOCK_FULL_KIBANA__:';
export const MOCK_CLUSTER_UUID = 'mock-cluster-uuid-1234';
export const MOCK_SERVICES_HOST = 'mock-services';
export const MOCK_ES_PORT = 9200;
export const MOCK_ES_MTLS_PORT = 9201;
export const MOCK_OTLP_PORT = 4318;
export const MOCK_ADMIN_PORT = 9999;

export const runCommand = (cmd, args, options = {}) =>
  new Promise((resolvePromise, reject) => {
    const child = spawn(cmd, args, {
      cwd: options.cwd ?? REPO_ROOT,
      env: options.env ?? process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stdoutChunks = [];
    const stderrChunks = [];
    child.stdout.on('data', (chunk) => stdoutChunks.push(chunk));
    child.stderr.on('data', (chunk) => stderrChunks.push(chunk));
    child.on('error', reject);
    child.on('close', (code, signal) => {
      const result = {
        exitCode: code ?? (signal ? 128 : 1),
        signal: signal ?? null,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
      };
      if (options.throwOnError && result.exitCode !== 0) {
        reject(
          new Error(
            `Command failed (${result.exitCode}): ${cmd} ${args.join(' ')}\n${
              result.stderr || result.stdout
            }`
          )
        );
        return;
      }
      resolvePromise(result);
    });
  });

export const runDocker = (args, options = {}) => runCommand('docker', args, options);

export const spawnDocker = (args, options = {}) =>
  spawn('docker', args, {
    cwd: options.cwd ?? REPO_ROOT,
    env: options.env ?? process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

export const createTempDir = (prefix) => mkdtempSync(join(tmpdir(), prefix));

export const removeTempDir = (dirPath) => {
  if (dirPath) {
    rmSync(dirPath, { recursive: true, force: true });
  }
};

export const createDockerNetwork = async (name) => {
  await runDocker(['network', 'create', name], { throwOnError: true });
};

export const removeDockerNetwork = async (name) => {
  await runDocker(['network', 'rm', name]).catch(() => undefined);
};

export const removeContainer = async (name) => {
  await runDocker(['rm', '-f', name]).catch(() => undefined);
};

export const getPublishedPort = async (containerName, containerPort) => {
  const res = await runDocker(['port', containerName, `${containerPort}/tcp`], {
    throwOnError: true,
  });
  const firstLine = res.stdout.trim().split('\n')[0] ?? '';
  const portStr = firstLine.split(':').pop();
  const parsed = Number(portStr);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`Unable to parse published port from "${res.stdout.trim()}"`);
  }
  return parsed;
};

export const adminRequest = (port, method, path, body) =>
  new Promise((resolvePromise, reject) => {
    const payload = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : undefined;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method,
        headers: payload
          ? { 'Content-Type': 'application/json', 'Content-Length': String(payload.byteLength) }
          : undefined,
        timeout: 5_000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if ((res.statusCode ?? 500) >= 400) {
            reject(new Error(`Admin ${method} ${path} failed (${res.statusCode}): ${text}`));
            return;
          }
          resolvePromise(text ? JSON.parse(text) : {});
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error(`Admin request timed out: ${path}`)));
    if (payload) {
      req.end(payload);
    } else {
      req.end();
    }
  });

export const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));

export const waitForAdminReady = async (port, maxAttempts = 50) => {
  const attempt = async (remaining) => {
    const ok = await adminRequest(port, 'GET', '/health')
      .then(() => true)
      .catch(() => false);
    if (ok) {
      return;
    }
    if (remaining <= 1) {
      throw new Error(`mock-services admin port ${port} did not become ready in time`);
    }
    await sleep(100);
    return attempt(remaining - 1);
  };
  await attempt(maxAttempts);
};

const createSignedCert = ({ commonName, issuerCert, issuerKey, serial, isCa, altNames }) => {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = serial;
  cert.validity.notBefore = new Date(Date.now() - 60_000);
  cert.validity.notAfter = new Date(Date.now() + 86_400_000);
  const attrs = [{ name: 'commonName', value: commonName }];
  cert.setSubject(attrs);
  cert.setIssuer(issuerCert ? issuerCert.subject.attributes : attrs);
  const extensions = [
    { name: 'basicConstraints', cA: isCa },
    isCa
      ? { name: 'keyUsage', keyCertSign: true, cRLSign: true, digitalSignature: true }
      : { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
    ...(isCa
      ? [{ name: 'subjectKeyIdentifier' }]
      : [{ name: 'extKeyUsage', serverAuth: Boolean(altNames), clientAuth: !altNames }]),
    ...(altNames ? [{ name: 'subjectAltName', altNames }] : []),
  ];
  cert.setExtensions(extensions);
  cert.sign(issuerKey ?? keys.privateKey, forge.md.sha256.create());
  return { cert, privateKey: keys.privateKey };
};

export const generateTlsFixtures = (targetDir) => {
  mkdirSync(targetDir, { recursive: true });
  const ca = createSignedCert({ commonName: 'kbn-bench-ca', serial: '01', isCa: true });
  const untrustedCa = createSignedCert({ commonName: 'untrusted-ca', serial: '02', isCa: true });
  const server = createSignedCert({
    commonName: MOCK_SERVICES_HOST,
    issuerCert: ca.cert,
    issuerKey: ca.privateKey,
    serial: '03',
    isCa: false,
    altNames: [
      { type: 2, value: MOCK_SERVICES_HOST },
      { type: 2, value: 'localhost' },
      { type: 7, ip: '127.0.0.1' },
    ],
  });
  const client = createSignedCert({
    commonName: 'kbn-bench-client',
    issuerCert: ca.cert,
    issuerKey: ca.privateKey,
    serial: '04',
    isCa: false,
  });

  const writePem = (name, pem) => writeFileSync(join(targetDir, name), pem, 'utf8');
  writePem('ca.crt', forge.pki.certificateToPem(ca.cert));
  writePem('untrusted-ca.crt', forge.pki.certificateToPem(untrustedCa.cert));
  writePem('server.crt', forge.pki.certificateToPem(server.cert));
  writePem('server.key', forge.pki.privateKeyToPem(server.privateKey));
  writePem('client.crt', forge.pki.certificateToPem(client.cert));
  writePem('client.key', forge.pki.privateKeyToPem(client.privateKey));

  const p12Keystore = forge.pkcs12.toPkcs12Asn1(client.privateKey, [client.cert], 'clientpass');
  writeFileSync(
    join(targetDir, 'client.p12'),
    Buffer.from(forge.asn1.toDer(p12Keystore).getBytes(), 'binary')
  );

  const p12Truststore = forge.pkcs12.toPkcs12Asn1(null, [ca.cert], 'trustpass');
  writeFileSync(
    join(targetDir, 'truststore.p12'),
    Buffer.from(forge.asn1.toDer(p12Truststore).getBytes(), 'binary')
  );
};

export const createPasswordProtectedKeystore = (filePath, password, entries) => {
  const iv = randomBytes(12);
  const salt = randomBytes(64);
  const key = pbkdf2Sync(password, salt, 10_000, 32, 'sha512');
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(entries), 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  const payload = Buffer.concat([salt, iv, tag, ciphertext]).toString('base64');
  writeFileSync(filePath, `1:${payload}`, 'utf8');
};
