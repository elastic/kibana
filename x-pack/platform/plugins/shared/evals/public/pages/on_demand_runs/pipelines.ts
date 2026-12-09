/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createContext, useContext } from 'react';
import { i18n } from '@kbn/i18n';
import {
  CI_PIPELINE_IDS,
  DEFAULT_CI_PIPELINE,
  type CiPipelineId,
} from '../../../common/ci_runs/ci_runs';
import { ON_DEMAND_RUNS_PATH } from '../../hooks/use_app_link';

const PIPELINE_PARAM = 'pipeline';

export const PIPELINE_LABELS: Record<CiPipelineId, string> = {
  on_demand: i18n.translate('xpack.evals.ciRuns.pipeline.onDemand', {
    defaultMessage: 'On-demand',
  }),
  pr: i18n.translate('xpack.evals.ciRuns.pipeline.pr', { defaultMessage: 'PR' }),
  daily: i18n.translate('xpack.evals.ciRuns.pipeline.daily', { defaultMessage: 'Daily' }),
  weekly: i18n.translate('xpack.evals.ciRuns.pipeline.weekly', { defaultMessage: 'Weekly' }),
};

/** The pipeline named in a `?pipeline=` query, or on-demand. */
export const readPipeline = (search: string): CiPipelineId => {
  const value = new URLSearchParams(search).get(PIPELINE_PARAM);
  return CI_PIPELINE_IDS.find((id) => id === value) ?? DEFAULT_CI_PIPELINE;
};

/** `?pipeline=...` for any pipeline but on-demand, so on-demand links stay as they were. */
export const toPipelineSearch = (pipeline: CiPipelineId): string =>
  pipeline === DEFAULT_CI_PIPELINE ? '' : `?${PIPELINE_PARAM}=${pipeline}`;

export const toRunPath = (buildNumber: number, pipeline: CiPipelineId): string =>
  `${ON_DEMAND_RUNS_PATH}/${buildNumber}${toPipelineSearch(pipeline)}`;

/** The pipeline of the run being shown, for components that call the run's APIs. */
export const RunPipelineContext = createContext<CiPipelineId>(DEFAULT_CI_PIPELINE);

export const useRunPipeline = (): CiPipelineId => useContext(RunPipelineContext);
