/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { UrlParts } from './url_parts';

type ServerUrlParts = UrlParts & {
  certificateAuthorities?: Array<string | Buffer>;
};

export interface ScoutServerConfig {
  serverless?: boolean;
  http2?: boolean;
  /**
   * Set when the test servers boot Kibana into the `preboot` stage on purpose and it never reaches
   * the `available` status (first-boot / interactive setup suites). Scout skips the post-startup
   * steps that require a fully booted, security-enabled Kibana, such as pre-creating the
   * Elasticsearch Security indexes via SAML authentication.
   */
  prebootOnly?: boolean;
  /**
   * Set when the Kibana config deliberately has no SAML provider, so the SAML login that Scout runs
   * after startup to pre-create the Elasticsearch Security indexes cannot work. Scout skips that
   * step, and the indexes are created on first use.
   */
  skipSecurityIndexPreCreation?: boolean;
  servers: {
    kibana: ServerUrlParts;
    elasticsearch: ServerUrlParts;
    linkedElasticsearch?: ServerUrlParts;
    fleet?: ServerUrlParts;
  };
  dockerServers: any;
  esTestCluster: {
    from: string;
    license?: string;
    files: string[];
    serverArgs: string[];
    esJavaOpts?: string;
    ssl: boolean;
    secureFiles?: string[];
  };
  esServerlessOptions?: {
    uiam: boolean;
    uiamOAuth?: boolean;
    /**
     * ISO-8601 lifetime of UIAM ephemeral tokens, from PT1M to PT72H (UIAM defaults to 3 days).
     * UIAM still rejects a token that local ES presents 5 minutes after issue.
     */
    uiamEphemeralTokenExpiration?: string;
    /** ISO-8601 lifetime of UIAM session access tokens, at least PT1M (UIAM defaults to PT1H). */
    uiamAccessTokenExpiration?: string;
    cps?: boolean;
    /**
     * Extra host IP to publish the serverless ES port on. Docker otherwise
     * binds loopback only, which an Endpoint VM cannot reach.
     */
    host?: string;
  };
  kbnTestServer: {
    env: any;
    buildArgs: string[];
    sourceArgs: string[];
    serverArgs: string[];
    useDedicatedTestRunner?: boolean;
    runOptions?: {
      wait?: RegExp;
      alwaysUseSource?: boolean;
    };
  };
}
