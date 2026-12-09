/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { SavedObjectsType } from '@kbn/core/server';
import { MAX_SCAN_HISTORY, type SourceScanStatus } from '../../common/source_scan';

/**
 * The scans of one connector in one space: the latest first, then its history. Its own hidden
 * type, because a running scan writes it every few seconds and that must never contend with the
 * ownership records (one object per space, written by every observation) or anything a person edits.
 */
export const NIGHTSHIFT_SCAN_STATUS_SO_TYPE = 'nightshift-scan-status';

/** One object per connector and source: the id is stable, so a scan always finds its own. */
export const scanStatusObjectId = (source: string, connectorId: string) =>
  `${source}:${connectorId}`;

export interface NightshiftScanStatusAttributes {
  source: string;
  connector_id: string;
  connector_name?: string;
  /** Newest first; [0] is the latest scan. */
  scans: SourceScanStatus[];
}

const attributesSchemaV1 = schema.object({
  source: schema.string({ maxLength: 50 }),
  connector_id: schema.string({ maxLength: 200 }),
  connector_name: schema.maybe(schema.string({ maxLength: 500 })),
  scans: schema.arrayOf(schema.object({}, { unknowns: 'allow' }), { maxSize: MAX_SCAN_HISTORY }),
});

export const nightshiftScanStatusSavedObjectType: SavedObjectsType<NightshiftScanStatusAttributes> =
  {
    name: NIGHTSHIFT_SCAN_STATUS_SO_TYPE,
    hidden: true,
    namespaceType: 'single',
    // Read by id or listed whole per space (a handful of connectors): nothing is searched.
    mappings: {
      dynamic: false,
      properties: {},
    },
    management: {
      importableAndExportable: false,
    },
    modelVersions: {
      1: {
        changes: [],
        schemas: {
          create: attributesSchemaV1,
          forwardCompatibility: attributesSchemaV1.extends({}, { unknowns: 'ignore' }),
        },
      },
    },
  };
