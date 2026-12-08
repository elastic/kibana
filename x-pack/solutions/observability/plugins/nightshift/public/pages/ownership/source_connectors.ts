/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Records store where they were seen as free text ("PagerDuty", "pagerduty-import",
 * "investigation: PagerDuty services kibana-sdh and service-sdh-kibana"). The lists only offer the
 * connectors configured for Nightshift, so a stored string is mapped to one of them or to none.
 */

export interface ConnectorLike {
  id: string;
  name: string;
  connector_type_id: string;
}

const BRANDS = ['github', 'rootly', 'pagerduty', 'slack', 'elasticsearch', 'kibana'];

/** Case, spaces, dashes and underscores do not matter: "PagerDuty", "pager-duty", "pagerduty". */
const normalise = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');

const connectorKeys = (connector: ConnectorLike): Set<string> => {
  const type = normalise(connector.connector_type_id.replace(/^\./, '')).replace(/(mcp|api)$/, '');
  const keys = new Set([normalise(connector.id), normalise(connector.name), type]);
  const named = `${normalise(connector.name)} ${type} ${normalise(connector.id)}`;
  BRANDS.filter((brand) => named.includes(brand)).forEach((brand) => keys.add(brand));
  return keys;
};

/**
 * The connector a stored source string names, or undefined. The whole string has to name it (or be
 * its import, e.g. "pagerduty-import"): a sentence that merely mentions PagerDuty maps to none.
 */
export const mapSourceToConnector = (
  source: string,
  connectors: readonly ConnectorLike[]
): ConnectorLike | undefined => {
  const wanted = normalise(source);
  const candidates = [wanted, wanted.replace(/import$/, '')].filter(Boolean);
  return connectors.find((connector) => {
    const keys = connectorKeys(connector);
    return candidates.some((candidate) => keys.has(candidate));
  });
};

export interface SourceOption {
  /** The connector's id. */
  value: string;
  label: string;
  count: number;
}

/** The configured connectors that have records, most records first. Never a stored string. */
export const sourceOptions = (
  rows: ReadonlyArray<{ connectors: string[] }>,
  connectors: readonly ConnectorLike[]
): SourceOption[] =>
  connectors
    .map((connector) => ({
      value: connector.id,
      label: connector.name,
      count: rows.filter((row) => row.connectors.includes(connector.id)).length,
    }))
    .filter(({ count }) => count > 0)
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
