/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';

export const MAX_HOST_LENGTH = 253;
export const MAX_SERVICE_NAME_LENGTH = 128;
export const MAX_SID_LENGTH = 30;

const HOSTNAME_PATTERN = /^[A-Za-z0-9_.-]+$/;

export const SERVICE_NAME_PATTERN = /^[A-Za-z0-9._-]+$/;

// A SID is an identifier, so only letters, digits, and `_`, `$`, `#` are accepted. That leaves out every character
// that is meaningful in a connect descriptor: parentheses, `=`, `,`, quotes, and whitespace.
export const SID_PATTERN = /^[A-Za-z][A-Za-z0-9_$#]*$/;

// A DNS name or IPv4 address, or an IPv6 literal without brackets (the client adds them where needed). The length is
// checked first because Zod still runs this check on a value that is over `.max()`, and the IPv6 check must not see it.
export const isSingleHost = (value: string): boolean =>
  value.length <= MAX_HOST_LENGTH &&
  (HOSTNAME_PATTERN.test(value) || z.ipv6().safeParse(value).success);

export const isValidSid = (value: string): boolean =>
  value.length <= MAX_SID_LENGTH && SID_PATTERN.test(value);

export const isValidServiceName = (value: string): boolean =>
  value.length <= MAX_SERVICE_NAME_LENGTH && SERVICE_NAME_PATTERN.test(value);

/** How the connector identifies the database on the listener. */
export type OracleDatabase =
  | { type: 'serviceName'; serviceName: string }
  | { type: 'sid'; sid: string };

export interface OracleConnectStringOptions {
  host: string;
  port: number;
  useTls: boolean;
  database: OracleDatabase | undefined;
}

// IPv6 literals must be bracketed in an Easy Connect string and in the URL used to look up custom host settings.
export const formatHost = (host: string): string => (host.includes(':') ? `[${host}]` : host);

/**
 * Builds the `connectString` for the driver. A service name uses the Easy Connect form, which cannot express a SID,
 * so a SID uses a connect descriptor instead.
 *
 * The descriptor is assembled only from the host, port, and SID after they pass the same checks as the connector
 * config, so a value can never add a second `ADDRESS`, an `ADDRESS_LIST`, or other descriptor text. That keeps the
 * single address that the allowed-hosts, proxy, and redirect checks cover as the only one the driver can dial.
 */
export const buildOracleConnectString = ({
  host,
  port,
  useTls,
  database,
}: OracleConnectStringOptions): string => {
  if (!isSingleHost(host)) {
    throw new Error('Oracle host must be a single hostname or IP address');
  }
  const protocol = useTls ? 'tcps' : 'tcp';

  if (database?.type === 'sid') {
    if (!isValidSid(database.sid)) {
      throw new Error(
        'Oracle SID must start with a letter and contain only letters, digits, underscores, dollar signs, and number signs'
      );
    }
    return `(DESCRIPTION=(ADDRESS=(PROTOCOL=${protocol})(HOST=${host})(PORT=${port}))(CONNECT_DATA=(SID=${database.sid})))`;
  }

  if (database?.type === 'serviceName') {
    if (!isValidServiceName(database.serviceName)) {
      throw new Error(
        'Oracle service name may contain only letters, digits, dots, underscores, and hyphens'
      );
    }
    return `${protocol}://${formatHost(host)}:${port}/${database.serviceName}`;
  }

  throw new Error('Oracle connector config needs a database service name or SID');
};
