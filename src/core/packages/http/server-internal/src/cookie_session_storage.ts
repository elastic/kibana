/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Request, ResponseToolkit, Server } from '@hapi/hapi';
import hapiAuthCookie from '@hapi/cookie';

import type { Logger } from '@kbn/logging';
import type {
  KibanaRequest,
  SessionStorageFactory,
  SessionStorage,
  SessionStorageCookieOptions,
  SessionStorageSetOptions,
} from '@kbn/core-http-server';

import { isDeepStrictEqual } from 'util';

import { ensureRawRequest } from '@kbn/core-http-router-server-internal';
import { createSessionCookiePassword } from './cookie_password';

class ScopedCookieSessionStorage<T extends object> implements SessionStorage<T> {
  constructor(
    private readonly log: Logger,
    private readonly server: Server,
    private readonly request: Request,
    private readonly cookieOptions: SessionStorageCookieOptions<T>
  ) {}

  private getResponseToolkit(): ResponseToolkit {
    return (this.request.cookieAuth as unknown as { h: ResponseToolkit }).h;
  }

  public async get(): Promise<T | null> {
    try {
      const session = await this.server.auth.test('security-cookie', this.request);

      // A browser can send several cookies, if it's not an array, just return the session value
      if (!Array.isArray(session.credentials)) {
        return session.credentials as T;
      }

      // If we have an array with one value, we're good also
      if (session.credentials.length === 1) {
        return session.credentials[0] as T;
      }

      // If we have more than one session, return the first one if they are all the same
      if (session.credentials.length > 1) {
        this.log.warn(
          `Found multiple auth sessions. Found:[${session.credentials.length}] sessions. Checking equality...`
        );
        const [firstSession, ...rest] = session.credentials;
        const allEqual = rest.every((s) => {
          return isDeepStrictEqual(s, firstSession);
        });
        if (allEqual) {
          this.log.error(
            `Found multiple auth sessions. Found:[${session.credentials.length}] equal sessions`
          );
          return firstSession as T;
        }
      }

      // Otherwise, we have more than one session that are not the same as each other
      // and won't be authing the user because we don't know which session identifies
      // the actual user. There's potential to change this behavior to ensure all valid sessions
      // identify the same user, or choose one valid one, but this is the safest option.
      this.log.error(
        `Found multiple auth sessions. Found:[${session.credentials.length}] unequal sessions`
      );
      return null;
    } catch (error) {
      this.log.debug(String(error));
      return null;
    }
  }

  public set(sessionValue: T, options?: SessionStorageSetOptions) {
    if (!options) {
      // Use default cookie auth
      return this.request.cookieAuth.set(sessionValue);
    }

    // Use custom cookie options
    const h = this.getResponseToolkit();
    const isSecure = options?.isSecure ?? this.cookieOptions.isSecure;
    const sameSite = options?.sameSite ?? this.cookieOptions.sameSite;

    h.state(this.cookieOptions.name, sessionValue, {
      isSecure,
      isSameSite: sameSite,
    });
  }

  public clear() {
    return this.request.cookieAuth.clear();
  }
}

function validateOptions(options: SessionStorageCookieOptions<any>) {
  if (options.sameSite === 'None' && options.isSecure !== true) {
    throw new Error('"SameSite: None" requires Secure connection');
  }
}

/**
 * Creates SessionStorage factory, which abstract the way of
 * session storage implementation and scoping to the incoming requests.
 *
 * @param log - logger instance
 * @param server - hapi server to create SessionStorage for
 * @param cookieOptions - cookies configuration
 * @param disableEmbedding - whether embedding is disabled
 * @param basePath - optional base path for the Kibana server
 */
export async function createCookieSessionStorageFactory<T extends object>(
  log: Logger,
  server: Server,
  cookieOptions: SessionStorageCookieOptions<T>,
  disableEmbedding: boolean,
  basePath?: string
): Promise<SessionStorageFactory<T>> {
  validateOptions(cookieOptions);

  function clearInvalidCookie(req: Request | undefined, path: string = basePath || '/') {
    // if the cookie did not include the 'path' attribute in the session value, it is a legacy cookie
    // we will assume that the cookie was created with the current configuration
    log.debug('Clearing invalid session cookie');
    // need to use Hapi toolkit to clear cookie with defined options
    if (req) {
      (req.cookieAuth as any).h.unstate(cookieOptions.name, { path });
    }
  }

  await server.register({ plugin: hapiAuthCookie });

  server.auth.strategy('security-cookie', 'cookie', {
    cookie: {
      name: cookieOptions.name,
      // Keys derived from encryptionKey with HKDF-SHA256, so iron seals new cookies without its
      // hard-coded PBKDF2-SHA1. Cookies sealed by earlier versions stay readable where SHA-1 is
      // allowed. See cookie_password.ts.
      password: createSessionCookiePassword(cookieOptions.encryptionKey),
      isSecure: cookieOptions.isSecure,
      path: basePath === undefined ? '/' : basePath,
      clearInvalid: false,
      isHttpOnly: true,
      isSameSite: cookieOptions.sameSite ?? false,
      isPartitioned:
        cookieOptions.sameSite === 'None' && cookieOptions.isSecure && !disableEmbedding,
      // These options only affect cookies sealed by earlier versions with the encryptionKey string;
      // cookies sealed with the derived keys don't use PBKDF2.
      // Override @hapi/iron's defaults so cookie sealing works under FIPS-mode OpenSSL.
      // Iron's default is iterations=1, which OpenSSL's FIPS provider rejects with
      // "Deriving bits failed". 1000 is the SP 800-132 minimum and is sufficient given
      // encryptionKey is already required to be a 32+ char high-entropy value.
      iron: {
        encryption: {
          saltBits: 256,
          algorithm: 'aes-256-cbc',
          iterations: 1000,
          minPasswordlength: 32,
        },
        integrity: {
          saltBits: 256,
          algorithm: 'sha256',
          iterations: 1000,
          minPasswordlength: 32,
        },
      },
    },
    validate: async (req: Request, session: T | T[]) => {
      const result = cookieOptions.validate(session);
      if (!result.isValid) {
        clearInvalidCookie(req, result.path);
      }
      return { isValid: result.isValid };
    },
  });

  return {
    asScoped(request: KibanaRequest) {
      return new ScopedCookieSessionStorage<T>(
        log,
        server,
        ensureRawRequest(request),
        cookieOptions
      );
    },
  };
}
