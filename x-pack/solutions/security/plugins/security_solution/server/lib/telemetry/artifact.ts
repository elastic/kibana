/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createVerify } from 'crypto';

import { cloneDeep } from 'lodash';
import AdmZip from 'adm-zip';
import type { ITelemetryReceiver } from './receiver';
import type { ESClusterInfo } from './types';
import { envProxyDispatcher } from './env_proxy';

/**
 * Interface for managing artifact fetching and retrieval.
 *
 * Implementations must define how to start the service with a given telemetry receiver,
 * fetch individual artifacts by name, and provide the manifest URL in use.
 */
export interface IArtifact {
  start(receiver: ITelemetryReceiver): Promise<void>;
  getArtifact(name: string): Promise<Manifest>;
  getManifestUrl(): string | undefined;
}

/**
 * Describes the shape of an artifact manifest and its modification state.
 *
 * @property data - The actual manifest data, format depends on implementation.
 * @property notModified - Indicates whether the manifest data has changed since last retrieval.
 */
export interface Manifest {
  data: unknown;
  notModified: boolean;
}

/**
 * An entry in the manifest cache that stores the manifest and its associated ETag value.
 *
 * @property manifest - The Manifest object representing the artifact manifest data and status.
 * @property etag - The ETag string returned by the CDN for cache validation.
 */
interface CacheEntry {
  manifest: Manifest;
  etag: string;
}

/**
 * Configuration details for the CDN used to fetch artifacts.
 *
 * @property url - The base URL of the CDN for artifact downloads.
 * @property pubKey - The public key string used to verify artifact signatures.
 */
export interface CdnConfig {
  url: string;
  pubKey: string;
}

const DEFAULT_CDN_CONFIG: CdnConfig = {
  url: 'https://artifacts.security.elastic.co',
  pubKey: `
-----BEGIN PUBLIC KEY-----
MIICIjANBgkqhkiG9w0BAQEFAAOCAg8AMIICCgKCAgEA6AB2sJ5M1ImN/bkQ7Te6
uI7vMXjN2yupEmh2rYz4gNzWS351d4JOhuQH3nzxfKdayHgusP/Kq2MXVqALH8Ru
Yu2AF08GdvYlQXPgEVI+tB/riekwU7PXZHdA1dY5/mEZ8SUSM25kcDJ3vTCzFTlL
gl2RNAdkR80d9nhvNSWlhWMwr8coQkr6NmujVU/Wa0w0EXbN1arjcG4qzbOCaR+b
cgQ9LRUoFfK9w+JJHDNjOI7rOmaIDA6Ep4oeDLy5AcGCE8bNmQzxZhRW7NvlNUGS
NTgU0CZTatVsL9AyP15W3k635Cpmy2SMPX+d/CFgvr8QPxtqdrz3q9iOeU3a1LMY
gDcFVmSzn5zieQEPfo/FcQID/gnCmkX0ADVMf1Q20ew66H7UCOejGaerbFZXYnTz
5AgQBWF2taOSSE7gDjGAHereeKp+1PR+tCkoDZIrPEjo0V6+KaTMuYS3oZj1/RZN
oTjQrdfeDj02mEIL+XkcWKAp03PYlWylVwgTMa178DDVuTWtS5lZL8j5LijlH9+6
xH8o++ghwfxp6ENLKDZPV5IvHHG7Vth9HScoPTQWQ+s8Bt26QENPUV2AbyxbJykY
mJfTDke3bEemHZzRbAmwiQ7VpJjJ4OfLGRy8Pp2AHo8kYIvWyM5+aLMxcxUaYdA9
5SxoDOgcDBA4lLb6XFLYiDUCAwEAAQ==
-----END PUBLIC KEY-----
`,
};

export class Artifact implements IArtifact {
  private manifestUrl?: string;
  private cdn?: CdnConfig;

  private readonly REQUEST_TIMEOUT_MS = 10_000;
  private receiver?: ITelemetryReceiver;
  private esClusterInfo?: ESClusterInfo;
  private cache: Map<string, CacheEntry> = new Map();

  public async start(receiver: ITelemetryReceiver, cdn: CdnConfig = DEFAULT_CDN_CONFIG) {
    this.receiver = receiver;
    this.esClusterInfo = await this.receiver.fetchClusterInfo();
    this.cdn = cdn;
    if (this.esClusterInfo?.version?.number) {
      const version =
        this.esClusterInfo.version.number.substring(
          0,
          this.esClusterInfo.version.number.indexOf('-')
        ) || this.esClusterInfo.version.number;
      this.manifestUrl = `${cdn.url}/downloads/kibana/manifest/artifacts-${version}.zip`;
    }
  }

  public async getArtifact(name: string): Promise<Manifest> {
    const requestUrl = new URL(this.getManifestUrl());
    const { username, password } = requestUrl;
    requestUrl.username = '';
    requestUrl.password = '';
    const headers = new Headers(this.headers(name));
    if ((username || password) && !headers.has('authorization')) {
      const credentials = `${decodeURIComponent(username)}:${decodeURIComponent(password)}`;
      headers.set('authorization', `Basic ${Buffer.from(credentials).toString('base64')}`);
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.REQUEST_TIMEOUT_MS);
    let response: Response;
    let data: ArrayBuffer;
    try {
      response = await fetch(requestUrl, {
        headers,
        signal: controller.signal,
        dispatcher: envProxyDispatcher,
      } as RequestInit);
      data = await response.arrayBuffer();
    } finally {
      clearTimeout(timeout);
    }
    switch (response.status) {
      case 200:
        const manifest = {
          data: await this.getManifest(name, Buffer.from(data)),
          notModified: false,
        };
        // only update etag if we got a valid manifest
        const etag = response.headers.get('etag');
        if (etag) {
          const cacheEntry = {
            manifest: { ...manifest, notModified: true },
            etag,
          };
          this.cache.set(name, cacheEntry);
        }
        return cloneDeep(manifest);
      case 304:
        return cloneDeep(this.getCachedManifest(name));
      case 404:
        // just in case, remove the entry
        this.cache.delete(name);
        throw Error(`No manifest resource found at url: ${this.manifestUrl}`);
      default:
        throw Error(`Failed to download manifest, unexpected status code: ${response.status}`);
    }
  }

  public getManifestUrl() {
    if (this.manifestUrl) {
      return this.manifestUrl;
    } else {
      throw Error(`No manifest url for version ${this.esClusterInfo?.version?.number}`);
    }
  }

  private getCachedManifest(name: string): Manifest {
    const entry = this.cache.get(name);
    if (!entry) {
      throw Error(`No cached manifest for name ${name}`);
    }
    return entry.manifest;
  }

  private async getManifest(name: string, data: Buffer): Promise<unknown> {
    const zip = new AdmZip(data);

    const manifestFile = zip.getEntries().find((entry) => {
      return entry.entryName === 'manifest.json';
    });

    const manifestSigFile = zip.getEntries().find((entry) => {
      return entry.entryName === 'manifest.sig';
    });

    if (!manifestFile) {
      throw Error('No manifest.json in artifact zip');
    }

    if (!manifestSigFile) {
      throw Error('No manifest.sig in artifact zip');
    }

    if (!this.isSignatureValid(manifestFile.getData(), manifestSigFile.getData())) {
      throw Error('Invalid manifest signature');
    }

    const manifest = JSON.parse(manifestFile.getData().toString());
    const relativeUrl = manifest.artifacts[name]?.relative_url;
    if (relativeUrl) {
      const url = `${this.cdn?.url}${relativeUrl}`;
      const requestUrl = new URL(url);
      const { username, password } = requestUrl;
      requestUrl.username = '';
      requestUrl.password = '';
      const headers = new Headers();
      if (username || password) {
        const credentials = `${decodeURIComponent(username)}:${decodeURIComponent(password)}`;
        headers.set('authorization', `Basic ${Buffer.from(credentials).toString('base64')}`);
      }
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), this.REQUEST_TIMEOUT_MS);
      try {
        const response = await fetch(requestUrl, {
          headers,
          signal: controller.signal,
          dispatcher: envProxyDispatcher,
        } as RequestInit);
        if (!response.ok) {
          await response.body?.cancel();
          throw Error(`Failed to download artifact, unexpected status code: ${response.status}`);
        }
        // Like axios, return a JSON artifact parsed and any other artifact (such as YAML) as text.
        const body = await response.text();
        try {
          return JSON.parse(body);
        } catch {
          return body;
        }
      } finally {
        clearTimeout(timeout);
      }
    } else {
      throw Error(`No artifact for name ${name}`);
    }
  }

  // morre info https://www.rfc-editor.org/rfc/rfc9110#name-etag
  private headers(name: string): Record<string, string> {
    const etag = this.cache.get(name)?.etag;
    if (etag) {
      return { 'If-None-Match': etag };
    }
    return {};
  }

  private isSignatureValid(data: Buffer, signature: Buffer): boolean {
    if (!this.cdn) {
      throw Error('No CDN configuration provided');
    }

    const verifier = createVerify('RSA-SHA256');
    verifier.update(data);
    verifier.end();

    return verifier.verify(this.cdn.pubKey, signature);
  }
}

export const artifactService = new Artifact();
