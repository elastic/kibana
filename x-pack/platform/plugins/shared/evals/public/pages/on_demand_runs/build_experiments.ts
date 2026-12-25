/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CiRunDetail } from '../../../common/ci_runs/ci_runs';

export interface ExperimentLink {
  label: string;
  url: string;
}

/** Where a build's experiments can be opened from this Kibana. */
export type BuildExperimentsTarget =
  /** This Kibana has them: the experiments list filtered to the build. */
  | { kind: 'local' }
  /** One experiment page in the Kibana that received the scores. */
  | { kind: 'external'; url: string }
  /** Several experiment pages (one per suite and model) in that Kibana. */
  | { kind: 'multiple'; links: ExperimentLink[] }
  | { kind: 'none' };

/** Experiment links of a build, one per suite × model, labelled `suite · model`. */
export const toExperimentLinks = ({ suites }: Pick<CiRunDetail, 'suites'>): ExperimentLink[] =>
  suites.flatMap(({ suite_id: suiteId, cells }) =>
    cells.flatMap(({ connector_id: connectorId, result_links: links }) =>
      links.map(({ url }) => ({ label: `${suiteId} · ${connectorId}`, url }))
    )
  );

export const resolveBuildExperiments = ({
  localExperimentCount,
  detail,
}: {
  localExperimentCount: number;
  detail?: Pick<CiRunDetail, 'suites'>;
}): BuildExperimentsTarget => {
  if (localExperimentCount > 0) {
    return { kind: 'local' };
  }
  const links = detail ? toExperimentLinks(detail) : [];
  if (links.length === 1) {
    return { kind: 'external', url: links[0].url };
  }
  if (links.length > 1) {
    return { kind: 'multiple', links };
  }
  return { kind: 'none' };
};
