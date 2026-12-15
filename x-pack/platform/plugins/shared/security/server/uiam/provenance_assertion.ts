/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createHash,
  createPrivateKey,
  createPublicKey,
  createSign,
  timingSafeEqual,
  X509Certificate,
  type KeyObject,
} from 'crypto';
import { readFileSync } from 'fs';

/** Case-sensitive marker that distinguishes an assertion from a shared secret. */
export const ASSERTION_PREFIX = 'Assertion';

/** JWT `typ` header. Keeps the assertion from being confused with an access token. */
const ASSERTION_TYPE = 'uiam-provenance+jwt';

/** UIAM SPIFFE identity used as the JWT audience. */
const ASSERTION_AUDIENCE = 'spiffe://uiam.elastic.co';

/** Recommended assertion lifetime from the half-token design. */
const ASSERTION_LIFETIME_MS = 30_000;

const CERTIFICATE_PEM = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;

export interface ProvenanceAssertionSignerConfig {
  /** Private key that corresponds to `chain[0]`. RSA or P-256 ECDSA. */
  key: KeyObject;
  /** Certificate chain, leaf first. */
  chain: X509Certificate[];
  /** Clock used for `iat`, `exp`, and the leaf expiry check. */
  now?: () => Date;
}

/**
 * Signs a short-lived provenance assertion over a credential this Kibana process received from
 * UIAM. `credential` is the bare secret, without a `Bearer ` or `ApiKey ` prefix.
 */
export class ProvenanceAssertionSigner {
  readonly #algorithm: 'RS256' | 'ES256';
  readonly #key: KeyObject;
  readonly #leaf: X509Certificate;
  readonly #x5c: string[];
  readonly #subject: string;
  readonly #now: () => Date;

  constructor(config: ProvenanceAssertionSignerConfig) {
    if (!config.chain.length) {
      throw new Error('provenance assertion: certificate chain must not be empty');
    }
    const leaf = config.chain[0];
    if (!leaf) {
      throw new Error('provenance assertion: certificate chain must not be empty');
    }

    this.#algorithm = signingAlgorithm(config.key, leaf);
    this.#key = config.key;
    this.#leaf = leaf;
    this.#x5c = config.chain.map((cert) => cert.raw.toString('base64'));
    this.#subject = subjectFromLeaf(leaf);
    this.#now = config.now ?? (() => new Date());
  }

  /** Returns the bare JWT. Callers prefix it with `Assertion `. */
  sign(credential: string): string {
    if (!credential) {
      throw new Error('provenance assertion: credential must not be empty');
    }

    const now = this.#now();
    if (now.getTime() > this.#leaf.validToDate.getTime()) {
      throw new Error(
        `provenance assertion: leaf certificate expired at ${this.#leaf.validToDate.toISOString()}`
      );
    }

    const issuedAt = Math.floor(now.getTime() / 1000);
    const header = { alg: this.#algorithm, typ: ASSERTION_TYPE, x5c: this.#x5c };
    const claims = {
      ath: createHash('sha256').update(credential).digest('base64url'),
      aud: ASSERTION_AUDIENCE,
      exp: issuedAt + Math.floor(ASSERTION_LIFETIME_MS / 1000),
      iat: issuedAt,
      sub: this.#subject,
    };
    const signingInput = `${base64UrlJson(header)}.${base64UrlJson(claims)}`;
    const signature = signJwt(this.#algorithm, this.#key, signingInput);
    return `${signingInput}.${signature}`;
  }
}

/** `Assertion <jwt>`, the value of `X-Client-Authentication`. */
export function provenanceAssertionHeader(jwt: string): string {
  return `${ASSERTION_PREFIX} ${jwt}`;
}

/** Reads the UIAM mTLS certificate and key. The certificate file is leaf first. */
export function loadProvenanceKeyPair(certPath: string, keyPath: string): {
  key: KeyObject;
  chain: X509Certificate[];
} {
  let certPem: string;
  let keyPem: string;
  try {
    certPem = readFileSync(certPath, 'utf8');
  } catch (error) {
    throw new Error('provenance assertion: failed to read the certificate file', { cause: error });
  }
  try {
    keyPem = readFileSync(keyPath, 'utf8');
  } catch (error) {
    throw new Error('provenance assertion: failed to read the key file', { cause: error });
  }

  const blocks = certPem.match(CERTIFICATE_PEM);
  if (!blocks?.length) {
    throw new Error('provenance assertion: certificate file has no certificate');
  }

  let key: KeyObject;
  try {
    key = createPrivateKey(keyPem);
  } catch (error) {
    throw new Error('provenance assertion: failed to parse the private key', { cause: error });
  }

  const chain = blocks.map((block, index) => {
    try {
      return new X509Certificate(block);
    } catch (error) {
      throw new Error(`provenance assertion: failed to parse certificate ${index}`, {
        cause: error,
      });
    }
  });
  return { key, chain };
}

function base64UrlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function signJwt(algorithm: 'RS256' | 'ES256', key: KeyObject, signingInput: string): string {
  if (algorithm === 'RS256') {
    return createSign('RSA-SHA256').update(signingInput).sign(key).toString('base64url');
  }
  return createSign('SHA256')
    .update(signingInput)
    .sign({ key, dsaEncoding: 'ieee-p1363' })
    .toString('base64url');
}

function signingAlgorithm(key: KeyObject, leaf: X509Certificate): 'RS256' | 'ES256' {
  if (key.asymmetricKeyType === 'rsa') {
    assertSamePublicKey(key, leaf, 'RSA');
    return 'RS256';
  }
  if (key.asymmetricKeyType === 'ec') {
    const curve = key.asymmetricKeyDetails?.namedCurve;
    if (curve !== 'prime256v1') {
      throw new Error(
        `provenance assertion: unsupported ECDSA curve ${curve ?? 'unknown'}; UIAM only accepts P-256`
      );
    }
    assertSamePublicKey(key, leaf, 'ECDSA');
    return 'ES256';
  }
  throw new Error(
    `provenance assertion: key type ${String(key.asymmetricKeyType)} is not supported`
  );
}

function assertSamePublicKey(key: KeyObject, leaf: X509Certificate, kind: 'RSA' | 'ECDSA'): void {
  const provided = spki(createPublicKey(key));
  const leafKey = spki(leaf.publicKey);
  if (provided.length !== leafKey.length || !timingSafeEqual(provided, leafKey)) {
    throw new Error(`provenance assertion: ${kind} key does not match the leaf certificate`);
  }
}

function spki(key: KeyObject): Buffer {
  const exported = key.export({ type: 'spki', format: 'der' });
  return Buffer.isBuffer(exported) ? exported : Buffer.from(exported);
}

function subjectFromLeaf(leaf: X509Certificate): string {
  const entries = sanEntries(leaf.subjectAltName);
  for (const entry of entries) {
    if (entry.startsWith('URI:')) {
      const uri = entry.slice('URI:'.length);
      if (uri.startsWith('spiffe:')) {
        return uri;
      }
    }
  }
  for (const entry of entries) {
    if (entry.startsWith('DNS:')) {
      const dns = entry.slice('DNS:'.length);
      // The SDK accepts a DNS name that starts with "eident.". Kibana's UIAM client
      // certificate spells that prefix "EIDENT.", for example
      // EIDENT.<project>.project.elasticsearch.type.<org>.organization. DNS names compare
      // without regard to case, so both spellings are the same name. The certificate's own
      // spelling is kept as the assertion subject.
      if (dns.toLowerCase().startsWith('eident.')) {
        return dns;
      }
    }
  }
  throw new Error(
    'provenance assertion: leaf certificate has no SPIFFE URI SAN and no eident DNS SAN'
  );
}

function sanEntries(subjectAltName: string | undefined): string[] {
  if (!subjectAltName) {
    return [];
  }
  return subjectAltName.split(/,\s+(?=[A-Za-z][A-Za-z0-9.]*:)/);
}
