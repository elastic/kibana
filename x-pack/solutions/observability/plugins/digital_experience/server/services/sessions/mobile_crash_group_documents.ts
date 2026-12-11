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
import { platformOf } from './mobile_summary_documents';
import type { EsqlRow } from './summary_documents';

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

/** One crash group summary per row of the mobile crash group query. */
export const toMobileCrashGroupDocuments = (rows: EsqlRow[]): MobileCrashGroupDocument[] =>
  rows.flatMap((row) => {
    const serviceName = stringOrNull(row.service);
    // The summaries are keyed by the lowercased id, whichever case the SDK sent.
    const sessionId = stringOrNull(row.session)?.toLowerCase() ?? null;
    const fingerprint = stringOrNull(row.fingerprint);
    const firstTime = stringOrNull(row.first_time);
    const lastTime = stringOrNull(row.last_time);
    if (!serviceName || !sessionId || !fingerprint || !firstTime || !lastTime) {
      return [];
    }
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
        network: { connection_type: stringOrNull(row.network_type) },
        geo: { country_iso: stringOrNull(row.country_iso) },
        app: { installation_id: stringOrNull(row.installation_id) },
        environment: stringOrNull(row.environment),
        platform: platformOf(osName, stringOrNull(row.sdk_name)),
      },
    ];
  });
