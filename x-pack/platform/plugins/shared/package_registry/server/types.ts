/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PackageRegistryConfig } from './config';

export interface RegistryRequestOptions {
  signal?: AbortSignal;
}

/** Reads one file from the registry. Rejects on any status other than 200. */
export type RegistryReader = (url: string, options?: RegistryRequestOptions) => Promise<Buffer>;

/** A package version that a backend listed. */
export interface RegistryPackageVersion {
  name: string;
  version: string;
  /** Where the backend that listed it finds it. Only that backend reads it. */
  locator: Readonly<Record<string, string>>;
}

/**
 * `required` refuses a package that cannot be verified. `optional` is Fleet's behaviour: a
 * package without a signature, or with no key to check it, is returned as `unknown`. In both,
 * a signature that does not verify is refused. Outside dev mode, `optional` acts as `required`.
 */
export type PackageVerificationPolicy = 'required' | 'optional';

export type PackageVerification =
  | { status: 'verified'; keyId: string }
  | { status: 'unknown'; reason: string };

export type SignatureCheck = { verified: true; keyId: string } | { verified: false; error: string };

export interface OpenPackageOptions extends RegistryRequestOptions {
  verification: PackageVerificationPolicy;
  /** Bounds the total size of the files read from the package. */
  maxUnpackedBytes: number;
}

/** A verified package, supported by this Kibana, whose files are read on demand. */
export interface OpenedPackage {
  name: string;
  version: string;
  verification: PackageVerification;
  /** Paths relative to the package root. */
  listFiles(): string[];
  readFile(path: string): Promise<Buffer>;
}

export interface GetPackageOptions extends OpenPackageOptions {
  /** Selects the files to read, by path relative to the package root. */
  include: (path: string) => boolean;
}

export interface RegistryPackage {
  name: string;
  version: string;
  /** The selected files, keyed by path relative to the package root. */
  files: Map<string, Buffer>;
  verification: PackageVerification;
}

export interface ListVersionsOptions extends RegistryRequestOptions {
  includePrerelease?: boolean;
}

export interface PackageRegistryClient {
  /** Where packages come from, for display: a registry URL without credentials, or a folder. */
  readonly location: string;
  /**
   * The versions that support this Kibana, highest first. Versions with a prerelease tag, such
   * as `2.0.0-beta.1`, are left out unless `includePrerelease` is true.
   */
  listVersions(name: string, options?: ListVersionsOptions): Promise<RegistryPackageVersion[]>;
  /**
   * Fetches a listed version and checks its signature by the given policy, then checks this
   * Kibana against the range the package declares. Files are read on demand.
   */
  openPackage(pkg: RegistryPackageVersion, options: OpenPackageOptions): Promise<OpenedPackage>;
  /** `openPackage`, then reads the files `include` selects. */
  getPackage(pkg: RegistryPackageVersion, options: GetPackageOptions): Promise<RegistryPackage>;
  /** Checks a detached signature of content the consumer already holds, against Elastic's key. */
  verifyPackageSignature(content: Buffer, armoredSignature: string): Promise<SignatureCheck>;
}

export interface CreateClientOptions {
  /**
   * Replaces the default reader, which applies `xpack.packageRegistry.proxyUrl`. For example,
   * the connector catalog passes the actions reader, so its proxy, TLS and allowedHosts apply.
   */
  read?: RegistryReader;
}

export interface PackageRegistryPluginSetup {
  /** Where packages come from, for display: a registry URL without credentials, or a folder. */
  readonly location: string;
  createClient(options?: CreateClientOptions): PackageRegistryClient;
}

export type PackageRegistryPluginStart = PackageRegistryPluginSetup;

/**
 * What a backend gives the client for an opened package. The client applies the rules every
 * backend shares: the verification policy, the Kibana version range and the size limit.
 */
export interface BackendPackage {
  verification: PackageVerification;
  /** The `conditions.kibana.version` range the package declares, unchecked. */
  kibanaVersionRange: unknown;
  listFiles(): string[];
  /** Throws `PackageSizeLimitError` when the file is larger than `maxBytes`. Not called in parallel. */
  readFile(path: string, maxBytes: number): Promise<Buffer>;
}

/** Speaks the API of one kind of registry. */
export interface RegistryBackend {
  /** Where packages come from, for display. */
  location: string;
  listVersions(name: string, options: RegistryRequestOptions): Promise<RegistryPackageVersion[]>;
  /**
   * Fetches a version and checks its signature before anything is unpacked. With the `required`
   * policy, a backend may refuse a package early, before downloading what cannot pass.
   */
  open(
    pkg: RegistryPackageVersion,
    options: RegistryRequestOptions & { verification: PackageVerificationPolicy }
  ): Promise<BackendPackage>;
}

export interface RegistryBackendRuntime {
  /** The running Kibana version, possibly with a build suffix such as -SNAPSHOT. */
  kibanaVersion: string;
  /** Network reads. Refuses every request when xpack.packageRegistry.isAirGapped is true. */
  read: RegistryReader;
  /** Reads Elastic's armored OpenPGP public key. Rejects when it cannot be read. */
  readPublicKey: () => Promise<string>;
  /** Bounds the size of a package zip that a backend reads without `read`. */
  maxPackageBytes: number;
}

/** Each backend takes its own settings from the plugin config. */
export type RegistryBackendFactory = (
  config: PackageRegistryConfig,
  runtime: RegistryBackendRuntime
) => RegistryBackend;
