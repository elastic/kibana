/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Fs from 'fs';
import Path from 'path';
import { X509Certificate } from 'crypto';
import { createFailError } from '@kbn/dev-cli-errors';
import type { DevSettings } from './settings';

/** Where the distributor's Tilt setup writes the client certificate Kibana authenticates with. */
export const getDistributorKibanaBundleDir = (settings: DevSettings): string =>
  Path.join(settings.repos.distributor, '.tilt', 'kibana');

/**
 * The DNS SAN shapes that carry a target id, as the distributor and Kibana's
 * `distributor_target_id.ts` both parse them.
 */
const TARGET_ID_SAN_PATTERNS = [
  /^eident\.([a-z0-9-]+)\.project\.[^.]+\.type\.[^.]+\.organization$/,
  /^([a-z0-9-]+)\.deployment\.[^.]+\.account$/,
];

/** Extracts the target id from the DNS SANs of a PEM certificate. */
export const readTargetIdFromCertificate = (pem: string): string | undefined => {
  const { subjectAltName } = new X509Certificate(pem);
  const dnsNames = (subjectAltName ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.startsWith('DNS:'))
    .map((entry) => entry.slice('DNS:'.length).toLowerCase());

  for (const dnsName of dnsNames) {
    for (const pattern of TARGET_ID_SAN_PATTERNS) {
      const match = pattern.exec(dnsName);
      if (match) {
        return match[1];
      }
    }
  }
  return undefined;
};

/**
 * The project the whole local deployment belongs to. The distributor never takes it from a
 * request: it reads it from the client certificate, so the CLI reads the same certificate
 * rather than assuming a value that could drift from what Kibana publishes under.
 */
export const resolveTargetId = (settings: DevSettings): string => {
  if (settings.targetIdOverride) {
    return settings.targetIdOverride;
  }

  const certificatePath = Path.join(getDistributorKibanaBundleDir(settings), 'client.crt');
  if (!Fs.existsSync(certificatePath)) {
    throw createFailError(
      `Cannot tell which project this deployment is for: ${certificatePath} does not exist.\n` +
        `Start the distributor (it writes that file), or pass --target-id.`
    );
  }

  const targetId = readTargetIdFromCertificate(Fs.readFileSync(certificatePath, 'utf8'));
  if (!targetId) {
    throw createFailError(
      `No DNS SAN of ${certificatePath} names a project or deployment. Pass --target-id.`
    );
  }
  return targetId;
};
