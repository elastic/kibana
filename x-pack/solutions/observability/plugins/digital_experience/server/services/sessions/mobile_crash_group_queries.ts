/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql } from '@elastic/esql';
import { pick } from 'lodash';
import { TELEMETRY_SDK_NAME } from '@kbn/apm-types';
import { CRASH_EVENTS, OTEL_LOGS_INDEX, resourceAttributeField } from '../../../common/otel_data';
import { withCrashFingerprint } from '../../../common/mobile/crash_groups';
import {
  isIosReport,
  isJavascriptCrash,
  reportOsVersion,
  reportRelease,
} from '../../../common/mobile/crash_fingerprint';
import { CRASH_TIME } from '../../../common/mobile/crash_time';
import {
  FREEZE_KINDS,
  cleanedValueOf,
  deviceModelOf,
  inValues,
  mobileColumn,
  nonEmpty,
  resultColumn,
} from '../../../common/mobile/fields';
import { isFreeze, isFreezeOfKind } from '../../../common/mobile/freezes';
import {
  SOURCE_SERVICE_NAME_FIELD,
  SOURCE_SESSION_ID_FIELD,
} from '../../../common/otel_source_fields';
import {
  MOBILE_SESSION_ATTRIBUTE_FIELDS,
  MOBILE_SESSION_ATTRIBUTE_GROUPS,
  mobileSessionEventsWithIndex,
  sessionIdVariants,
} from './mobile_summary_queries';
import {
  ESQL_MAX_ROWS,
  PAGE_KEY_COLUMN,
  attributeColumn,
  attributeQueryParts,
  renderStats,
  texts,
  type CompanionQueryOf,
} from './summary_queries';

const PAGE_KEY_SEPARATOR = '\n';
const SESSION_KEY = 'session_key';

/**
 * The session's network and country, as its summary reads them: from its latest log record or span
 * with any field of their group, a crash ranked below every other one, as it's sent with the next
 * launch's.
 */
const { network, geo } = MOBILE_SESSION_ATTRIBUTE_GROUPS;
const {
  seenEvals: SESSION_SEEN_EVALS,
  stats: SESSION_STATS,
  evals: SESSION_EVALS,
} = attributeQueryParts(
  pick(MOBILE_SESSION_ATTRIBUTE_FIELDS, [...network, ...geo]),
  { network, geo },
  'attribute_rank'
);

/**
 * One row per crash or freeze group of each session of `sessionIds`, from the on-time crash and
 * freeze records since `?rebuild_from`, as the session query reads them. A crash counts at the time
 * it happened, a freeze at its `@timestamp`; the release and OS are the ones that crashed, the
 * network and country the session's. The rows
 * are sorted on a key per group, so a session with more groups than a response holds is read in
 * pages, each from `after` the last.
 */
export const mobileCrashGroupSummaryQuery: CompanionQueryOf = (
  { rebuildFrom, changedTo },
  sessionIds,
  maxRows = ESQL_MAX_ROWS,
  after
) => {
  const crashTime = resultColumn('crashTime');
  const crashRelease = resultColumn('crashRelease');
  const crashOsVersion = resultColumn('crashOsVersion');
  const kind = resultColumn('kind');
  const records = esql(
    `${mobileSessionEventsWithIndex('rebuild_from', 'changed_to')}
  AND ${SOURCE_SESSION_ID_FIELD} IN (${texts(sessionIdVariants(sessionIds))})`
  ).pipe`EVAL attribute_rank = CASE(COALESCE(${inValues(
    'eventName',
    CRASH_EVENTS
  )}, false), @timestamp - 100 years, @timestamp)`
    .pipe(
      `EVAL ${SESSION_KEY} = TO_LOWER(${SOURCE_SESSION_ID_FIELD}), ${SESSION_SEEN_EVALS.join(', ')}`
    )
    .pipe(
      `INLINE STATS ${renderStats(
        SESSION_STATS,
        ' '
      )} BY ${SOURCE_SERVICE_NAME_FIELD}, ${SESSION_KEY}`
    )
    .pipe(`EVAL ${SESSION_EVALS.join(', ')}`)
    .pipe`WHERE ${esql.col('_index')} LIKE ${`*${OTEL_LOGS_INDEX}`} AND (${inValues(
    'eventName',
    CRASH_EVENTS
  )} OR ${isFreeze()})`
    .pipe`EVAL ${crashTime} = CASE(${inValues('eventName', CRASH_EVENTS)}, ${esql.exp(
    CRASH_TIME
  )}, @timestamp),
      ${kind} = CASE(${isFreezeOfKind(FREEZE_KINDS.anr)}, ${FREEZE_KINDS.anr}, ${isFreezeOfKind(
        FREEZE_KINDS.hang
      )}, ${FREEZE_KINDS.hang}, "crash"),
      ${crashRelease} = ${reportRelease()},
      ${crashOsVersion} = ${reportOsVersion()}`
    .pipe`EVAL ${crashRelease} = COALESCE(${nonEmpty(crashRelease)}, ${nonEmpty(
    esql.col(MOBILE_SESSION_ATTRIBUTE_FIELDS.appVersion[0])
  )}),
      ${crashOsVersion} = COALESCE(${nonEmpty(crashOsVersion)}, ${nonEmpty(
        mobileColumn('osVersion')
      )})`;
  const environment = esql.exp`COALESCE(${MOBILE_SESSION_ATTRIBUTE_FIELDS.environment.map((field) =>
    nonEmpty(esql.col(field))
  )})`;
  const pageKey = esql.col(PAGE_KEY_COLUMN);
  const keyed = withCrashFingerprint(records).pipe`EVAL ${pageKey} = CONCAT(${esql.col(
    SOURCE_SERVICE_NAME_FIELD
  )}, ${PAGE_KEY_SEPARATOR}, ${kind}, ${PAGE_KEY_SEPARATOR}, ${resultColumn('fingerprint')})`;
  const page = after === undefined ? keyed : keyed.pipe`WHERE ${pageKey} > ${after}`;
  // By kind too, so a crash and a freeze that share a stored grouping key stay two groups.
  const groups = page.pipe`STATS
      type = LAST(${mobileColumn('exceptionType')}, ${crashTime}),
      count = COUNT(*),
      first_time = MIN(${crashTime}),
      last_time = MAX(${crashTime}),
      times = VALUES(${crashTime}),
      release = LAST(${crashRelease}, ${crashTime}),
      os_name = LAST(${mobileColumn('osName')}, ${crashTime}),
      sdk_name = LAST(${esql.col(resourceAttributeField(TELEMETRY_SDK_NAME))}, ${crashTime}),
      os_version = LAST(${crashOsVersion}, ${crashTime}),
      device_model = LAST(${cleanedValueOf(mobileColumn('deviceModelIdentifier'))}, ${crashTime}),
      device_model_name = LAST(${deviceModelOf()}, ${crashTime}),
      network_type = LAST(${esql.col(attributeColumn('networkConnectionType'))}, ${crashTime}),
      country_iso = LAST(${esql.col(attributeColumn('countryIso'))}, ${crashTime}),
      installation_id = LAST(${nonEmpty(mobileColumn('installationId'))}, ${crashTime}),
      environment = LAST(${environment}, ${crashTime}),
      ios_reports = COUNT(*) WHERE ${isIosReport()},
      javascript_crashes = COUNT(*) WHERE ${isJavascriptCrash()}
    BY service = ${esql.col(SOURCE_SERVICE_NAME_FIELD)},
      session = TO_LOWER(${esql.col(SOURCE_SESSION_ID_FIELD)}),
      ${resultColumn('fingerprint')},
      ${kind},
      ${pageKey}`.pipe`SORT ${pageKey}`.pipe`LIMIT ${maxRows}`;
  return {
    query: groups.addSetCommand('unmapped_fields', 'nullify').print('pipe-multiline'),
    params: [{ rebuild_from: rebuildFrom }, { changed_to: changedTo }],
  };
};
