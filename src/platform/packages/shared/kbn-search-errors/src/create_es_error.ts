/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ApplicationStart, CoreStart } from '@kbn/core/public';
import type { AbstractDataView } from '@kbn/data-views-plugin/common';
import { i18n } from '@kbn/i18n';
import { CircuitBreakerError } from './circuit_breaker_error';
import { EsError } from './es_error';
import { getEsqlUnknownColumnNames } from './get_esql_unknown_column_names';
import { getEsqlUnknownIndexNames } from './get_esql_unknown_index_names';
import { getNotFoundIndexNames } from './get_not_found_index_names';
import { getUnauthorizedIndexNames } from './get_unauthorized_index_names';
import { PainlessError } from './painless_error';
import { TsdbError } from './tsdb_error';
import type { IEsError } from './types';
import { UnauthorizedIndexError } from './unauthorized_index_error';
import { UnknownColumnError } from './unknown_column_error';
import { UnknownIndexError } from './unknown_index_error';

export interface Services {
  application: ApplicationStart;
  docLinks: CoreStart['docLinks'];
}

function getNestedCauses(errorCause: estypes.ErrorCause): estypes.ErrorCause[] {
  // Give shard failures priority, then try to get the error navigating nested objects
  if (errorCause.failed_shards) {
    return (errorCause.failed_shards as estypes.ShardFailure[]).map(
      (shardFailure) => shardFailure.reason
    );
  }
  return errorCause.caused_by ? getNestedCauses(errorCause.caused_by) : [errorCause];
}

export function createEsError(
  err: IEsError,
  openInInspector: () => void,
  services: Services,
  dataView?: AbstractDataView
) {
  const rootCauses = err.attributes?.error ? getNestedCauses(err.attributes?.error) : [];

  const painlessCause = rootCauses.find((errorCause) => {
    return errorCause.lang && errorCause.lang === 'painless';
  });
  if (painlessCause) {
    return new PainlessError(err, openInInspector, painlessCause, services.application, dataView);
  }

  const tsdbCause = rootCauses.find((errorCause) => {
    return (
      errorCause.type === 'illegal_argument_exception' &&
      errorCause.reason &&
      /\]\[counter\] is not supported for aggregation/.test(errorCause.reason)
    );
  });
  if (tsdbCause) {
    return new TsdbError(err, openInInspector, tsdbCause, services.docLinks);
  }

  const causeReason = rootCauses[0]?.reason ?? err.attributes?.error?.reason;
  const message = causeReason
    ? causeReason
    : i18n.translate('searchErrors.esError.unknownRootCause', { defaultMessage: 'unknown' });

  // A search can fail on several shards for different reasons, and any other failure keeps the plain error.
  const isCircuitBreakerError =
    rootCauses.length > 0 &&
    rootCauses.every((errorCause) => errorCause.type === 'circuit_breaking_exception');
  if (isCircuitBreakerError) {
    return new CircuitBreakerError(err, message, openInInspector, rootCauses);
  }

  const unknownIndexNames = [...getEsqlUnknownIndexNames(err), ...getNotFoundIndexNames(err)];
  if (unknownIndexNames.length) {
    return new UnknownIndexError(err, message, openInInspector, unknownIndexNames);
  }

  // Checked after the data sources, because a missing data source can be why a column is missing.
  const unknownColumnNames = getEsqlUnknownColumnNames(err);
  if (unknownColumnNames.length) {
    return new UnknownColumnError(err, message, openInInspector, unknownColumnNames);
  }

  const unauthorizedIndexNames = getUnauthorizedIndexNames(err);
  if (unauthorizedIndexNames.length) {
    return new UnauthorizedIndexError(err, message, openInInspector, unauthorizedIndexNames);
  }

  return new EsError(err, message, openInInspector);
}
