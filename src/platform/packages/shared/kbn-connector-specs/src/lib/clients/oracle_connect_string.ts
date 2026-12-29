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

// Excludes every character that is meaningful in a connect descriptor, such as parentheses and `=`.
export const SID_PATTERN = /^[A-Za-z][A-Za-z0-9_$#]*$/;

// Accepts one DNS name, IPv4 address, or unbracketed IPv6 literal.
export const isSingleHost = (value: string): boolean =>
  // The length check comes first because Zod still runs this check on a value that is over `.max()`.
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

// Brackets an IPv6 literal for an Easy Connect string and the custom host settings lookup.
export const formatHost = (host: string): string => (host.includes(':') ? `[${host}]` : host);

/** Thrown when the saved config cannot be turned into a connect string; the user can fix it. */
export class OracleConnectStringError extends Error {}

/** Builds the driver `connectString`: Easy Connect for a service name, a connect descriptor for a SID. */
export const buildOracleConnectString = ({
  host,
  port,
  useTls,
  database,
}: OracleConnectStringOptions): string => {
  // Every value is re-checked here so none can add a second `ADDRESS` or `ADDRESS_LIST`, which keeps the single
  // address covered by the allowed-hosts, proxy, and redirect checks the only one the driver can dial.
  if (!isSingleHost(host)) {
    throw new OracleConnectStringError('Oracle host must be a single hostname or IP address');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new OracleConnectStringError('Oracle port must be an integer from 1 to 65535');
  }
  const protocol = useTls ? 'tcps' : 'tcp';

  if (database?.type === 'sid') {
    if (!isValidSid(database.sid)) {
      throw new OracleConnectStringError(
        'Oracle SID must start with a letter and contain only letters, digits, underscores, dollar signs, and number signs'
      );
    }
    return `(DESCRIPTION=(ADDRESS=(PROTOCOL=${protocol})(HOST=${host})(PORT=${port}))(CONNECT_DATA=(SID=${database.sid})))`;
  }

  if (database?.type === 'serviceName') {
    if (!isValidServiceName(database.serviceName)) {
      throw new OracleConnectStringError(
        'Oracle service name may contain only letters, digits, dots, underscores, and hyphens'
      );
    }
    return `${protocol}://${formatHost(host)}:${port}/${database.serviceName}`;
  }

  throw new OracleConnectStringError(
    'Oracle connector config needs a database service name or SID'
  );
};
