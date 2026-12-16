/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { existsSync } from 'fs';
import type { WorkloadIdentityConfig } from '../config';

/**
 * TODO(poc): remove once kibana-controller injects `xpack.cloud.workload_identity`.
 *
 * Proof-of-concept fallback so a serverless project running this branch can reach the Workload
 * Identity Issuer with no configuration override: it points the client at the project's own HTTP
 * certificate (its SAN carries the `EIDENT.<projectId>.project...` identity the ingress proxy
 * maps) and at the internal issuer hostname of the project's region.
 */

/** Where serverless Kibana pods mount the project HTTP certificate and key. */
export const SERVERLESS_HTTP_CERTIFICATE_PATH = '/mnt/elastic-internal/http-certs/tls.crt';
export const SERVERLESS_HTTP_KEY_PATH = '/mnt/elastic-internal/http-certs/tls.key';

const ISSUER_ENVIRONMENTS = ['qa', 'staging'] as const;

const hostLabels = (value: string | undefined): string[] | undefined => {
  if (!value) return undefined;
  let host = value.trim().toLowerCase();
  try {
    host = new URL(host.includes('://') ? host : `https://${host}`).hostname;
  } catch {
    return undefined;
  }
  return host.split('.').filter(Boolean);
};

/**
 * Builds `https://workload-identity-issuer-internal.<region>.<csp>.svc[.<env>].elastic.cloud`.
 * Region and csp come from the cloud config; the environment label comes from whichever host
 * carries one (`qa` or `staging`), production having none.
 */
export const buildInternalIssuerUrl = ({
  csp,
  region,
  hosts,
}: {
  csp: string | undefined;
  region: string | undefined;
  hosts: Array<string | undefined>;
}): string | undefined => {
  const normalizedCsp = csp?.trim().toLowerCase();
  const normalizedRegion = region?.trim().toLowerCase().replace(/^(aws|gcp|azure)-/, '');
  if (!normalizedCsp || !normalizedRegion) return undefined;
  const environment = hosts
    .map(hostLabels)
    .find((labels) => labels?.some((label) => ISSUER_ENVIRONMENTS.includes(label as never)))
    ?.find((label) => ISSUER_ENVIRONMENTS.includes(label as never));
  const suffix = environment ? `.${environment}` : '';
  return `https://workload-identity-issuer-internal.${normalizedRegion}.${normalizedCsp}.svc${suffix}.elastic.cloud`;
};

export const getPocServerlessWorkloadIdentityDefaults = ({
  isServerlessEnabled,
  csp,
  region,
  hosts,
  fileExists = existsSync,
}: {
  isServerlessEnabled: boolean;
  csp: string | undefined;
  region: string | undefined;
  hosts: Array<string | undefined>;
  fileExists?: (path: string) => boolean;
}): WorkloadIdentityConfig | undefined => {
  if (!isServerlessEnabled) return undefined;
  const issuerUrl = buildInternalIssuerUrl({ csp, region, hosts });
  if (!issuerUrl) return undefined;
  if (!fileExists(SERVERLESS_HTTP_CERTIFICATE_PATH) || !fileExists(SERVERLESS_HTTP_KEY_PATH)) {
    return undefined;
  }
  return {
    issuer_url: issuerUrl,
    ssl: { certificate: SERVERLESS_HTTP_CERTIFICATE_PATH, key: SERVERLESS_HTTP_KEY_PATH },
  };
};
