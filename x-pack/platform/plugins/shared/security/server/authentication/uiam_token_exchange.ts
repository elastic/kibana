/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import {
  HTTPAuthorizationHeader,
  isUiamBearerCredential,
  isUiamCredential,
} from '@kbn/core-security-server';
import type { UiamTokenExchange } from '@kbn/security-plugin-types-server';
import { lazySchema, z } from '@kbn/zod';

import { ES_CLIENT_AUTHENTICATION_HEADER } from '../../common/constants';
import { SERVICE_ACCOUNT_TOKEN_MAX_LENGTH } from '../../common/service_accounts';
import type { UiamServicePublic } from '../uiam';

/** The subset of UIAM's `_authenticate` response this class depends on. */
const exchangeResponseSchema = lazySchema(() =>
  z.object({ token: z.string().min(1).max(SERVICE_ACCOUNT_TOKEN_MAX_LENGTH) })
);

interface UiamInboundTokenExchangeOptions {
  logger: Logger;
  uiam: UiamServicePublic;
}

/**
 * Exchanges a UIAM bearer token that another Elastic service presented on a real request for a
 * token that Kibana holds. Kibana then vouches only for a token that UIAM issued to it, never for a
 * token that a caller presented.
 */
export class UiamInboundTokenExchange implements UiamTokenExchange {
  private readonly logger: Logger;
  private readonly uiam: UiamServicePublic;

  constructor({ logger, uiam }: UiamInboundTokenExchangeOptions) {
    this.logger = logger;
    this.uiam = uiam;
  }

  async exchangeInboundToken(request: KibanaRequest, signal?: AbortSignal): Promise<string> {
    // A fake request was built by Kibana code, so its headers prove nothing about who presented
    // the token. Only a real request carries the presenting service's own client authentication.
    if (request.isFakeRequest) {
      throw new Error('A UIAM token can only be exchanged from a real inbound request.');
    }

    const authorization = HTTPAuthorizationHeader.parseFromRequest(request);
    if (!authorization || !isUiamBearerCredential(authorization)) {
      throw new Error('A UIAM token exchange requires a UIAM bearer token.');
    }

    const clientAuthentication = request.headers[ES_CLIENT_AUTHENTICATION_HEADER];
    if (typeof clientAuthentication !== 'string' || clientAuthentication.length === 0) {
      throw new Error(
        `A UIAM token exchange requires the presenting service's ${ES_CLIENT_AUTHENTICATION_HEADER} header.`
      );
    }

    // UIAM call failures are logged (status only) by the UIAM service and propagate unchanged.
    const response = await this.uiam.exchangeToken(
      authorization,
      { sharedSecret: clientAuthentication },
      signal
    );

    const parsed = exchangeResponseSchema.safeParse(response);
    if (!parsed.success || !isUiamCredential(parsed.data.token)) {
      this.logger.error(
        `UIAM token exchange response failed validation${
          parsed.success ? ': the token is not a UIAM credential' : `: ${parsed.error.message}`
        }`
      );
      throw new Error('UIAM did not return a properly formatted token for the exchange.');
    }

    return parsed.data.token;
  }
}
