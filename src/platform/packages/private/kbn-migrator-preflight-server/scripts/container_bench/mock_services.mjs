/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { readFileSync } from 'fs';
import http from 'http';
import https from 'https';
import { join } from 'path';
import { buildScenarioIndexResponse } from './mock_es_responses.mjs';

const MANIFEST_PATH =
  process.env.MOCK_MANIFEST_PATH ?? '/usr/share/kibana/config_defaults/migrator-manifest.json';
const CERTS_DIR = process.env.MOCK_CERTS_DIR ?? '/certs';
const ES_PORT = Number(process.env.MOCK_ES_PORT ?? 9200);
const ES_MTLS_PORT = Number(process.env.MOCK_ES_MTLS_PORT ?? 9201);
const OTLP_PORT = Number(process.env.MOCK_OTLP_PORT ?? 4318);
const ADMIN_PORT = Number(process.env.MOCK_ADMIN_PORT ?? 9999);
const CLUSTER_UUID = 'mock-cluster-uuid-1234';

const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
const serverCert = readFileSync(join(CERTS_DIR, 'server.crt'), 'utf8');
const serverKey = readFileSync(join(CERTS_DIR, 'server.key'), 'utf8');
const caCert = readFileSync(join(CERTS_DIR, 'ca.crt'), 'utf8');

const state = {
  scenario: 'ok',
  esRequests: [],
  otlpRequests: [],
  inFlightSlowRequests: 0,
};

const writeJson = (res, statusCode, body) => {
  const payload = Buffer.from(JSON.stringify(body), 'utf8');
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Content-Length': String(payload.byteLength),
  });
  res.end(payload);
};

const readBody = (req) =>
  new Promise((resolvePromise) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolvePromise(Buffer.concat(chunks)));
  });

const handleEsRequest = (req, res) => {
  const method = req.method ?? 'GET';
  const rawUrl = req.url ?? '/';
  state.esRequests.push({ method, url: rawUrl });

  if (state.scenario === 'http_401') {
    const authHeader = req.headers.authorization ?? '';
    writeJson(res, 401, {
      error: `Unauthorized token echo: ${authHeader} password=MY_SECRET_PASS_1234`,
    });
    return;
  }

  if (state.scenario === 'slow_for_signal') {
    state.inFlightSlowRequests += 1;
    const timer = setTimeout(() => {
      state.inFlightSlowRequests = Math.max(0, state.inFlightSlowRequests - 1);
      writeJson(res, 200, {
        cluster_uuid: CLUSTER_UUID,
        version: { number: manifest.kibanaVersion },
      });
    }, 15_000);
    req.on('close', () => {
      clearTimeout(timer);
      state.inFlightSlowRequests = Math.max(0, state.inFlightSlowRequests - 1);
    });
    return;
  }

  const parsed = new URL(rawUrl, 'https://localhost');
  if (parsed.pathname === '/') {
    writeJson(res, 200, {
      cluster_uuid: CLUSTER_UUID,
      version: { number: manifest.kibanaVersion },
    });
    return;
  }

  const decodedPath = decodeURIComponent(parsed.pathname.slice(1));
  const prefix = decodedPath.endsWith('_*') ? decodedPath.slice(0, -2) : decodedPath;
  writeJson(res, 200, buildScenarioIndexResponse(manifest, prefix, state.scenario));
};

const handleOtlpRequest = async (req, res) => {
  const body = await readBody(req);
  const contentType = String(req.headers['content-type'] ?? '');
  const parsedJson = contentType.includes('application/json')
    ? JSON.parse(body.toString('utf8'))
    : undefined;
  state.otlpRequests.push({
    method: req.method,
    url: req.url,
    contentType,
    headers: req.headers,
    byteLength: body.byteLength,
    json: parsedJson,
  });
  writeJson(res, 200, {});
};

const handleAdminRequest = async (req, res) => {
  const parsed = new URL(req.url ?? '/', 'http://localhost');
  if (req.method === 'GET' && parsed.pathname === '/health') {
    writeJson(res, 200, { ok: true });
    return;
  }
  if (req.method === 'GET' && parsed.pathname === '/state') {
    const nonGetCount = state.esRequests.filter((r) => r.method !== 'GET').length;
    writeJson(res, 200, {
      scenario: state.scenario,
      esRequests: state.esRequests,
      nonGetCount,
      inFlightSlowRequests: state.inFlightSlowRequests,
      otlpRequests: state.otlpRequests,
    });
    return;
  }
  if (req.method === 'POST' && parsed.pathname === '/reset') {
    const raw = await readBody(req);
    const body = raw.byteLength > 0 ? JSON.parse(raw.toString('utf8')) : {};
    state.esRequests = [];
    state.otlpRequests = [];
    state.inFlightSlowRequests = 0;
    state.scenario = typeof body.scenario === 'string' ? body.scenario : 'ok';
    writeJson(res, 200, { ok: true, scenario: state.scenario });
    return;
  }
  writeJson(res, 404, { error: 'not found' });
};

const esServer = https.createServer({ cert: serverCert, key: serverKey }, handleEsRequest);
const esMtlsServer = https.createServer(
  { cert: serverCert, key: serverKey, ca: caCert, requestCert: true, rejectUnauthorized: true },
  handleEsRequest
);
const otlpServer = http.createServer(handleOtlpRequest);
const adminServer = http.createServer(handleAdminRequest);

esServer.listen(ES_PORT, '0.0.0.0');
esMtlsServer.listen(ES_MTLS_PORT, '0.0.0.0');
otlpServer.listen(OTLP_PORT, '0.0.0.0');
adminServer.listen(ADMIN_PORT, '0.0.0.0');

const shutdown = () => {
  esServer.close();
  esMtlsServer.close();
  otlpServer.close();
  adminServer.close();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
