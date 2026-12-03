/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Client, Entry } from 'ldapts';
import { ldapResultCode, type LdapTarget } from './ldap_utils';

export type LdapValue = string | string[] | Buffer | Buffer[];

export interface LdapEntry {
  dn: string;
  attributes: Record<string, LdapValue>;
}

export interface LdapChange {
  operation: 'add' | 'replace' | 'delete';
  attribute: string;
  values: string[] | Buffer[];
}

export interface LdapSearchRequest {
  baseDn: string;
  filter: string;
  scope: 'base' | 'one' | 'sub';
  /** Omitted: all user attributes. */
  attributes?: string[];
  /** Attributes returned as Buffers instead of text, for example objectSid. */
  binaryAttributes?: string[];
  pageSize: number;
  /** Number of pages already returned to the caller; this call returns the next one. */
  pagesRead: number;
  /** 0: no client limit. */
  sizeLimit: number;
  /** Search the read-only server list (for example an Active Directory Global Catalog). */
  readOnlyServers?: boolean;
}

export interface LdapSearchPage {
  entries: LdapEntry[];
  hasMore: boolean;
  sizeLimitExceeded: boolean;
  /** The server URL that answered. */
  url: string;
}

export interface LdapConnection {
  client: Client;
  url: string;
}

/** Opens a TLS connection to the first reachable server of the list and binds. */
export type OpenLdapConnection = (targets: LdapTarget[]) => Promise<LdapConnection>;

export const CONNECTION_LOST_CODE = 'LDAP_CONNECTION_LOST';
/** The Actions default for xpack.actions.maxResponseContentLength. */
export const DEFAULT_MAX_RESPONSE_BYTES = 1024 * 1024;
export const CONFIGURATION_ERROR_CODE = 'LDAP_CONFIGURATION';

const toEntry = ({ dn, ...attributes }: Entry): LdapEntry => ({ dn, attributes });

const valueBytes = (value: unknown): number => {
  if (Array.isArray(value)) return value.reduce((sum: number, v) => sum + valueBytes(v), 0);
  return Buffer.isBuffer(value) ? value.length : Buffer.byteLength(String(value));
};

/** The size of a page as received: DNs, attribute names and values. */
const pageBytes = (entries: Entry[]): number =>
  entries.reduce(
    (sum, entry) =>
      sum +
      Object.entries(entry).reduce(
        (bytes, [name, value]) => bytes + Buffer.byteLength(name) + valueBytes(value),
        0
      ),
    0
  );

const closeQuietly = async (client: Client | undefined): Promise<void> => {
  try {
    await client?.unbind();
  } catch {
    // The socket is already closed.
  }
};

/**
 * A bound LDAP connection with the operations a connector needs. Every connection is TLS (ldaps://
 * or StartTLS) and authenticated; when the pooled connection dropped (an idle timeout on the
 * server), it is opened again with the same TLS and bind before the next operation, never re-used
 * unauthenticated or unencrypted.
 */
export class LdapClient {
  private connection?: LdapConnection;
  private reconnecting?: Promise<LdapConnection>;

  constructor(
    private readonly open: OpenLdapConnection,
    private readonly servers: LdapTarget[],
    private readonly readOnlyServers: LdapTarget[],
    /** The Actions response size limit (xpack.actions.maxResponseContentLength). */
    public readonly maxResponseBytes: number = DEFAULT_MAX_RESPONSE_BYTES
  ) {}

  public get url(): string | undefined {
    return this.connection?.url;
  }

  public get hasReadOnlyServers(): boolean {
    return this.readOnlyServers.length > 0;
  }

  public async connect(): Promise<string> {
    return (await this.live()).url;
  }

  public async close(): Promise<void> {
    // A reconnect in progress would set a connection after this close.
    await this.reconnecting?.catch(() => undefined);
    await closeQuietly(this.connection?.client);
    this.connection = undefined;
  }

  /** Reads one entry by DN (scope base). Returns null when the entry does not exist (result 32). */
  public async read(
    dn: string,
    attributes?: string[],
    binaryAttributes: string[] = []
  ): Promise<LdapEntry | null> {
    return this.run(async (client) => {
      try {
        const { searchEntries } = await client.search(dn, {
          scope: 'base',
          filter: '(objectClass=*)',
          attributes,
          explicitBufferAttributes: binaryAttributes,
        });
        return searchEntries[0] ? toEntry(searchEntries[0]) : null;
      } catch (err) {
        if (ldapResultCode(err) === 32) return null;
        throw err;
      }
    });
  }

  /**
   * The attribute names a search filter tests, in order (an extensible match without an attribute
   * gives an empty name). Throws when the filter is not a valid RFC 4515 filter.
   */
  public async filterAttributes(filter: string): Promise<string[]> {
    const { FilterParser } = await import('ldapts');
    let parsed: unknown;
    try {
      parsed = FilterParser.parseString(filter);
    } catch (err) {
      throw new Error(`the filter is not valid: ${(err as Error).message}`);
    }
    const names: string[] = [];
    const walk = (node: unknown): void => {
      const {
        filters,
        filter: inner,
        attribute,
        matchType,
      } = node as {
        filters?: unknown[];
        filter?: unknown;
        attribute?: unknown;
        matchType?: unknown;
      };
      if (Array.isArray(filters)) filters.forEach(walk);
      else if (inner !== undefined) walk(inner);
      else if (typeof attribute === 'string') names.push(attribute);
      else names.push(typeof matchType === 'string' ? matchType : '');
    };
    walk(parsed);
    return names;
  }

  /**
   * Returns one page of a paged search (Simple Paged Results control). The search runs on its own
   * connection, which is closed afterwards, so no paged result set stays open on the pooled
   * connection. A later page is reached by reading and skipping the pages before it. ldapts hands
   * over whole pages only, so every page read (skipped, returned or read ahead) is measured when it
   * arrives, and the search stops at the first page above the response limit.
   */
  public async searchPage(request: LdapSearchRequest): Promise<LdapSearchPage> {
    const targets = request.readOnlyServers ? this.readOnlyServers : this.servers;
    if (targets.length === 0) {
      throw Object.assign(new Error('No read-only servers are configured'), {
        code: CONFIGURATION_ERROR_CODE,
      });
    }
    const { client, url } = await this.open(targets);
    try {
      const pages = client.searchPaginated(request.baseDn, {
        scope: request.scope,
        filter: request.filter,
        attributes: request.attributes,
        explicitBufferAttributes: request.binaryAttributes ?? [],
        paged: { pageSize: request.pageSize },
        // One more than the caller's limit tells "exactly the limit" apart from "more than the limit".
        sizeLimit: request.sizeLimit > 0 ? request.sizeLimit + 1 : 0,
      });
      const checkSize = (entries: Entry[]): void => {
        const bytes = pageBytes(entries);
        if (bytes > this.maxResponseBytes) {
          throw new Error(
            `a page of the search is ${bytes} bytes, above the ${this.maxResponseBytes}-byte response limit; request fewer attributes or a smaller pageSize`
          );
        }
      };
      let before = 0;
      let index = 0;
      for await (const page of pages) {
        checkSize(page.searchEntries);
        if (index < request.pagesRead) {
          before += page.searchEntries.length;
          index++;
          continue;
        }
        let entries = page.searchEntries.map(toEntry);
        const remaining = request.sizeLimit - before;
        if (request.sizeLimit > 0 && entries.length > remaining) {
          entries = entries.slice(0, Math.max(remaining, 0));
          return { entries, hasMore: false, sizeLimitExceeded: true, url };
        }
        // The generator only yields another page when the server returned a non-empty cookie.
        const next = await pages.next();
        if (!next.done) checkSize(next.value.searchEntries);
        // The limit is reached at the end of this page: a next page only holds entries beyond it.
        if (request.sizeLimit > 0 && entries.length === remaining) {
          return { entries, hasMore: false, sizeLimitExceeded: !next.done, url };
        }
        return { entries, hasMore: !next.done, sizeLimitExceeded: false, url };
      }
      return { entries: [], hasMore: false, sizeLimitExceeded: false, url };
    } finally {
      await closeQuietly(client);
    }
  }

  public async modify(dn: string, changes: LdapChange[]): Promise<void> {
    const { Attribute, Change } = await import('ldapts');
    await this.run((client) =>
      client.modify(
        dn,
        changes.map(
          ({ operation, attribute, values }) =>
            new Change({ operation, modification: new Attribute({ type: attribute, values }) })
        )
      )
    );
  }

  public async add(dn: string, attributes: Record<string, string[]>): Promise<void> {
    await this.run((client) => client.add(dn, attributes));
  }

  public async del(dn: string): Promise<void> {
    await this.run((client) => client.del(dn));
  }

  /** Renames or moves an entry; newDn is the full new DN (new RDN and new parent). */
  public async modifyDN(dn: string, newDn: string): Promise<void> {
    await this.run((client) => client.modifyDN(dn, newDn));
  }

  /** The pooled connection, opened again when it dropped; concurrent callers share one reconnect. */
  private async live(): Promise<LdapConnection> {
    const current = this.connection;
    if (current && current.client.isConnected && current.client.isBound) return current;
    if (!this.reconnecting) {
      this.reconnecting = (async () => {
        await closeQuietly(current?.client);
        this.connection = undefined;
        this.connection = await this.open(this.servers);
        return this.connection;
      })().finally(() => {
        this.reconnecting = undefined;
      });
    }
    return this.reconnecting;
  }

  private async run<T>(operation: (client: Client) => Promise<T>): Promise<T> {
    const { client } = await this.live();
    try {
      return await operation(client);
    } catch (err) {
      if (!client.isConnected) {
        // The lease pool replaces a client whose connection broke during an operation.
        throw Object.assign(
          new Error(`The connection to the LDAP server was lost: ${(err as Error).message}`),
          { code: CONNECTION_LOST_CODE }
        );
      }
      throw err;
    }
  }
}
