/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { SeenInData } from '@kbn/nightshift-investigations-plugin/common';
import type { NightshiftSource } from '@kbn/nightshift-shared';

/** One signal of a service (traces, logs, metrics) and the detection sources that read it. */
export interface SignalCoverage {
  type: string;
  /** `data_stream.dataset` values seen for it. */
  datasets: string[];
  sources: Array<Pick<NightshiftSource, 'id' | 'title'>>;
}

const escapeRegExp = (text: string) => text.replace(/[.+?^${}()|[\]\\]/g, '\\$&');

/** The index patterns a source's ES|QL reads: `FROM logs-*, traces-apm*` gives two patterns. */
export const indexPatternsOf = (esql: string): string[] => {
  const match = /^\s*(?:FROM|TS)\s+([^|\n]+)/i.exec(esql);
  if (!match) {
    return [];
  }
  return match[1]
    .split(',')
    .map((pattern) => pattern.trim().replace(/^"|"$/g, ''))
    .filter((pattern) => pattern.length > 0 && !pattern.includes(':'));
};

const patternToRegExp = (pattern: string) =>
  new RegExp(`^${pattern.split('*').map(escapeRegExp).join('.*')}$`);

/**
 * Whether a source's FROM pattern reaches a data stream. This is a pattern match on the name
 * (`<type>-<dataset>-<namespace>`), not a query run: it says the source looks in that data, not
 * that it finds the service in it.
 */
export const sourceReadsDataset = (
  source: Pick<NightshiftSource, 'esql'>,
  type: string,
  dataset: string
): boolean => {
  const streams = [`${type}-${dataset}-default`, `${type}-${dataset}`];
  return indexPatternsOf(source.esql).some((pattern) => {
    const regexp = patternToRegExp(pattern);
    return streams.some((stream) => regexp.test(stream));
  });
};

/** Each signal the data showed for a service, with the enabled sources that read its datasets. */
export const detectionCoverage = (
  seen: SeenInData | undefined,
  sources: readonly NightshiftSource[]
): SignalCoverage[] =>
  (seen?.signals ?? []).map((signal) => {
    const datasets = signal.datasets.map(({ dataset }) => dataset);
    const reading = sources.filter(
      (source) =>
        source.enabled &&
        datasets.some((dataset) => sourceReadsDataset(source, signal.type, dataset))
    );
    return {
      type: signal.type,
      datasets,
      sources: reading.map(({ id, title }) => ({ id, title })),
    };
  });

/** True when something was seen and every signal has at least one source. */
export const isCovered = (coverage: readonly SignalCoverage[]): boolean =>
  coverage.length > 0 && coverage.every(({ sources }) => sources.length > 0);

/** True when the service has telemetry and at least one signal is read by some source. */
export const hasAnyCoverage = (coverage: readonly SignalCoverage[]): boolean =>
  coverage.some(({ sources }) => sources.length > 0);

/** A detection source to suggest: one query over the logs of every service in the scope. */
export interface SuggestedSource {
  title: string;
  description: string;
  tags: string[];
  esql: string;
}

const quote = (name: string) => `"${name.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/**
 * One logs source for a team's or service's services, when some of their logs are read by no
 * source yet. It reads `logs-*` filtered to those services by `service.name`, so a single source
 * covers all of their logs. Undefined when every log signal is already covered, or none was seen.
 */
export const suggestedSource = (
  label: string,
  services: ReadonlyArray<{ name: string; seen?: SeenInData }>,
  sources: readonly NightshiftSource[]
): SuggestedSource | undefined => {
  const uncovered = services.filter(({ seen }) =>
    detectionCoverage(seen, sources).some(({ type, sources: reading }) => {
      return type === 'logs' && reading.length === 0;
    })
  );
  if (uncovered.length === 0) {
    return undefined;
  }
  const names = [...new Set(services.filter(({ seen }) => hasLogs(seen)).map(({ name }) => name))];
  return {
    title: i18n.translate('xpack.nightshift.detectionCoverage.suggestedTitle', {
      defaultMessage: '{label} logs',
      values: { label },
    }),
    description: i18n.translate('xpack.nightshift.detectionCoverage.suggestedDescription', {
      defaultMessage: 'Logs of {services}, for {label}.',
      values: { services: names.join(', '), label },
    }),
    tags: [],
    esql: `FROM logs-* | WHERE service.name IN (${names.map(quote).join(', ')})`,
  };
};

const hasLogs = (seen: SeenInData | undefined) =>
  (seen?.signals ?? []).some(({ type }) => type === 'logs');
