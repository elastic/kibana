/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Records store where they were seen as free text ("PagerDuty", "pagerduty-import",
 * "my-otel-demo-cluster", "investigation: PagerDuty services …"). The lists only offer the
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

const connectorTypeKey = (connector: ConnectorLike): string =>
  normalise(connector.connector_type_id.replace(/^\./, '')).replace(/(mcp|api)$/, '');

const connectorKeys = (
  connector: ConnectorLike
): {
  id: string;
  name: string;
  type: string;
  brands: string[];
} => {
  const type = connectorTypeKey(connector);
  const name = normalise(connector.name);
  const id = normalise(connector.id);
  const named = `${name} ${type} ${id}`;
  return {
    id,
    name,
    type,
    brands: BRANDS.filter((brand) => named.includes(brand)),
  };
};

/**
 * The connector a stored source string names, or undefined. Prefers an exact id or name match so
 * two Elasticsearch connectors do not steal each other's finds via the shared "elasticsearch"
 * brand. Type / brand only match when a single configured connector owns that key.
 */
export const mapSourceToConnector = (
  source: string,
  connectors: readonly ConnectorLike[]
): ConnectorLike | undefined => {
  const wanted = normalise(source);
  if (!wanted) {
    return undefined;
  }
  const candidates = [wanted, wanted.replace(/import$/, '')].filter(Boolean);

  const byIdOrName = connectors.find((connector) => {
    const keys = connectorKeys(connector);
    return candidates.some((candidate) => candidate === keys.id || candidate === keys.name);
  });
  if (byIdOrName) {
    return byIdOrName;
  }

  // Type or brand: only when exactly one connector claims it (otherwise Source would be ambiguous).
  for (const candidate of candidates) {
    const typeOrBrandHits = connectors.filter((connector) => {
      const keys = connectorKeys(connector);
      return keys.type === candidate || keys.brands.includes(candidate);
    });
    if (typeOrBrandHits.length === 1) {
      return typeOrBrandHits[0];
    }
  }
  return undefined;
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
