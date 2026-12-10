/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DATA_SCAN_CONNECTOR_ID,
  DATA_SCAN_CONNECTOR_NAME,
  DATA_SCAN_SOURCE,
  normalizeEvidenceSource,
  type SandboxConnector,
  type ScanSource,
} from '@kbn/nightshift-investigations-plugin/common';
import { scanSourceOf } from '../../../components/entities/sandbox_connector/connector_scan';

/** One row of the Connector filter: a connector the space has (or the cluster's own data). */
export interface ConnectedSource {
  /** Unique per row. */
  key: string;
  /**
   * What picking the row puts in the URL / wiki Connector filter. Per connector this is the
   * connector id (stable); the display name stays on `name`.
   */
  filterValue: string;
  /** The connector's name, for rows that are a connector. */
  name?: string;
  /** Set when the source can be scanned; used by Rescan only, not for wiki filtering. */
  scanSource?: ScanSource;
  connectorId?: string;
}

/**
 * Values that identify this row on a wiki node's `connectors`: the filter value (usually the
 * connector id), the connector name, and legacy name stamps so older pages still match.
 */
export const connectorMatchValues = (row: ConnectedSource): string[] => {
  const values = new Set<string>([row.filterValue]);
  if (row.connectorId && row.connectorId !== row.filterValue) {
    values.add(row.connectorId);
  }
  if (row.name && row.name !== row.filterValue) {
    values.add(row.name);
  }
  return [...values];
};

/**
 * @deprecated Prefer {@link connectorMatchValues}. Kept for callers that still fold brand
 * aliases into a connector row (Source used to be per-connector).
 */
export const sourceMatchValues = (row: ConnectedSource): string[] => {
  const values = new Set<string>(connectorMatchValues(row));
  // Brand scan types fold into the connector row for legacy Source expansion.
  if (
    row.scanSource &&
    row.scanSource !== row.filterValue &&
    (row.scanSource !== DATA_SCAN_SOURCE || row.filterValue === DATA_SCAN_SOURCE)
  ) {
    values.add(row.scanSource);
  }
  for (const candidate of [row.filterValue, row.name]) {
    const brand = normalizeEvidenceSource(candidate);
    if (
      brand &&
      brand !== row.filterValue &&
      (brand !== DATA_SCAN_SOURCE || row.filterValue === DATA_SCAN_SOURCE)
    ) {
      values.add(brand);
    }
  }
  return [...values];
};

/**
 * Expand URL / filter Connector values through connected rows so a selected name still finds
 * id-tagged pages and vice versa.
 */
export const expandConnectorFilters = (
  selected: readonly string[],
  connected: readonly ConnectedSource[]
): string[] => {
  if (selected.length === 0) {
    return [];
  }
  const expanded = new Set<string>();
  for (const value of selected) {
    expanded.add(value);
    for (const row of connected) {
      const match = connectorMatchValues(row);
      if (match.includes(value) || row.key === value) {
        for (const alias of match) {
          expanded.add(alias);
        }
      }
    }
  }
  return [...expanded];
};

/**
 * Expand Source (brand) filter values. A brand stays a brand; a legacy connector name/id in the
 * URL maps to that connector's system brand when known.
 */
export const expandSourceFilters = (
  selected: readonly string[],
  connected: readonly ConnectedSource[]
): string[] => {
  if (selected.length === 0) {
    return [];
  }
  const brands = new Set<string>();
  for (const value of selected) {
    const asBrand = normalizeEvidenceSource(value);
    if (asBrand) {
      brands.add(asBrand);
      continue;
    }
    const row = connected.find(
      (candidate) =>
        candidate.key === value ||
        candidate.filterValue === value ||
        candidate.connectorId === value ||
        candidate.name === value ||
        sourceMatchValues(candidate).includes(value)
    );
    const fromRow = row?.scanSource
      ? normalizeEvidenceSource(row.scanSource) ?? row.scanSource
      : undefined;
    brands.add(fromRow ?? value);
  }
  return [...brands];
};

/**
 * One row per real connector, from the connectors list. The cluster's own data is always there
 * (the data scan needs no connector). GitHub, Rootly and PagerDuty (native or as an HTTP preset)
 * and every External Elasticsearch connector can be scanned. Slack is listed without a scan. Any
 * other connector (a plain HTTP one) is not a knowledge source and is left out; its entries, if it
 * has any, are listed by the caller from the entries' own connectors.
 */
export const getConnectedSources = (
  connectors: readonly SandboxConnector[],
  { hasDataScan = false }: { hasDataScan?: boolean } = {}
): ConnectedSource[] => {
  const rows: ConnectedSource[] = hasDataScan
    ? [
        {
          key: DATA_SCAN_SOURCE,
          filterValue: DATA_SCAN_CONNECTOR_ID,
          name: DATA_SCAN_CONNECTOR_NAME,
          scanSource: DATA_SCAN_SOURCE,
          connectorId: DATA_SCAN_CONNECTOR_ID,
        },
      ]
    : [];
  for (const connector of connectors) {
    // The same rule as the Settings connectors table.
    const scanSource: ScanSource | undefined = scanSourceOf(connector);
    if (scanSource) {
      rows.push({
        key: connector.id,
        // Connector filter is per instance (id); name is for display and legacy page stamps.
        filterValue: connector.id,
        name: connector.name,
        scanSource,
        connectorId: connector.id,
      });
    } else if (connector.connector_type_id.toLowerCase().includes('slack')) {
      // Tool provenance writes `slack`, not the connector id or name.
      rows.push({
        key: connector.id,
        filterValue: 'slack',
        name: connector.name,
        connectorId: connector.id,
      });
    }
  }
  return rows;
};
