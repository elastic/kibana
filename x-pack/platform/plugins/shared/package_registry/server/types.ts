/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface RegistryRequestOptions {
  signal?: AbortSignal;
}

/** Reads one file from the registry. Rejects on any status other than 200. */
export type RegistryReader = (url: string, options?: RegistryRequestOptions) => Promise<Buffer>;

/** A package version listed by the registry search. */
export interface RegistryPackageVersion {
  name: string;
  version: string;
  /** Registry path of the zip. */
  download: string;
  /** Registry path of the detached signature of the zip, when the registry has one. */
  signaturePath?: string;
}

/**
 * `required` refuses a package that cannot be verified. `optional` is Fleet's behaviour: a
 * package without a signature, or with no key to check it, is returned as `unknown`. In both,
 * a signature that does not verify is refused.
 */
export type PackageVerificationPolicy = 'required' | 'optional';

export type PackageVerification =
  | { status: 'verified'; keyId: string }
  | { status: 'unknown'; reason: string };

export type SignatureCheck = { verified: true; keyId: string } | { verified: false; error: string };

export interface GetPackageOptions extends RegistryRequestOptions {
  /** Selects the files to unpack, by path relative to the package root. */
  include: (path: string) => boolean;
  /** Bounds the unpacked size of the selected files. */
  maxUnpackedBytes: number;
  verification: PackageVerificationPolicy;
}

export interface RegistryPackage {
  name: string;
  version: string;
  /** The package's manifest.yml. */
  manifestYaml: string;
  /** The selected files, keyed by path relative to the package root. */
  files: Map<string, Buffer>;
  verification: PackageVerification;
}

export interface PackageRegistryClient {
  readonly registryUrl: string;
  /** The versions that support this Kibana, highest first. */
  listVersions(name: string, options?: RegistryRequestOptions): Promise<RegistryPackageVersion[]>;
  /**
   * Downloads a listed version, checks its signature by the given policy before unpacking
   * anything, checks this Kibana against its `conditions.kibana.version`, then unpacks the
   * selected files.
   */
  getPackage(pkg: RegistryPackageVersion, options: GetPackageOptions): Promise<RegistryPackage>;
  /** Checks a detached signature of a zip the consumer already holds, against Elastic's key. */
  verifyPackageSignature(zip: Buffer, armoredSignature: string): Promise<SignatureCheck>;
}

export interface CreateClientOptions {
  /**
   * Replaces the default reader, which applies `xpack.packageRegistry.proxyUrl`. For example,
   * the connector catalog passes the actions reader, so its proxy, TLS and allowedHosts apply.
   */
  read?: RegistryReader;
}

export interface PackageRegistryPluginSetup {
  readonly registryUrl: string;
  createClient(options?: CreateClientOptions): PackageRegistryClient;
}

export type PackageRegistryPluginStart = PackageRegistryPluginSetup;
