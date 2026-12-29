/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { castArray } from 'lodash';
import { numberOr, stringOrNull } from '../../lib/helpers/values';
import type { MobileCrashGroupDocument, MobileCrashGroupKind } from './mobile_crash_groups_index';
import { platformOf, screenNamesOf } from './mobile_summary_documents';
import type { EsqlRow } from './summary_documents';
import { attributeColumn } from './summary_queries';

const KINDS: readonly MobileCrashGroupKind[] = ['crash', 'anr', 'hang'];

const kindOf = (value: unknown): MobileCrashGroupKind =>
  KINDS.find((kind) => kind === value) ?? 'crash';

/**
 * A crash group summary's id: a hash of what identifies it, as a stored grouping key can be long
 * enough to take an id past Elasticsearch's 512 bytes.
 */
export const crashGroupDocumentId = ({
  service,
  session,
  kind,
  fingerprint,
}: Pick<MobileCrashGroupDocument, 'service' | 'session' | 'kind' | 'fingerprint'>): string =>
  createHash('sha256')
    .update(JSON.stringify([service.name, session.id, kind, fingerprint]))
    .digest('base64url');

// The summaries are keyed by the lowercased id, whichever case the SDK sent.
const sessionKeyOf = (row: EsqlRow): { serviceName: string | null; sessionId: string | null } => ({
  serviceName: stringOrNull(row.service),
  sessionId: stringOrNull(row.session)?.toLowerCase() ?? null,
});

const KEY_SEPARATOR = '\n';

/**
 * One crash group summary per row of the mobile crash group query. Its network and country are its
 * session's, from the row of the same batch's session query, so the sessions and the crash groups a
 * network or country filter keeps are the same.
 */
export const toMobileCrashGroupDocuments = (
  rows: EsqlRow[],
  sessionRows: EsqlRow[]
): MobileCrashGroupDocument[] => {
  const sessionsByKey = new Map(
    sessionRows.map((sessionRow) => {
      const { serviceName, sessionId } = sessionKeyOf(sessionRow);
      return [`${serviceName}${KEY_SEPARATOR}${sessionId}`, sessionRow];
    })
  );
  return rows.flatMap((row) => {
    const { serviceName, sessionId } = sessionKeyOf(row);
    const fingerprint = stringOrNull(row.fingerprint);
    const firstTime = stringOrNull(row.first_time);
    const lastTime = stringOrNull(row.last_time);
    if (!serviceName || !sessionId || !fingerprint || !firstTime || !lastTime) {
      return [];
    }
    const session = sessionsByKey.get(`${serviceName}${KEY_SEPARATOR}${sessionId}`) ?? {};
    const osName = stringOrNull(row.os_name);
    return [
      {
        session: { id: sessionId },
        service: { name: serviceName },
        fingerprint,
        kind: kindOf(row.kind),
        ios_report: numberOr(row.ios_reports, 0) > 0,
        javascript: numberOr(row.javascript_crashes, 0) > 0,
        type: stringOrNull(row.type),
        count: numberOr(row.count, 0),
        first_time: firstTime,
        last_time: lastTime,
        times: castArray(row.times ?? []).filter(
          (time): time is string => typeof time === 'string'
        ),
        release: stringOrNull(row.release),
        os: { name: osName, version: stringOrNull(row.os_version) },
        device: {
          model: stringOrNull(row.device_model),
          model_name: stringOrNull(row.device_model_name),
        },
        network: {
          connection_type: stringOrNull(session[attributeColumn('networkConnectionType')]),
        },
        geo: { country_iso: stringOrNull(session[attributeColumn('countryIso')]) },
        app: { installation_id: stringOrNull(row.installation_id) },
        environment: stringOrNull(row.environment),
        platform: platformOf(osName),
        screen_names: screenNamesOf(row.screen_names),
      },
    ];
  });
};
