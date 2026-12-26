/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LogRateAnalysisType } from '@kbn/aiops-log-rate-analysis';
import { isPopulatedObject } from '@kbn/ml-is-populated-object';

import type { LogRateAnalysisDataGenerator } from '../../services/aiops/log_rate_analysis_data_generator';

interface TestDataTableActionLogPatternAnalysis {
  type: 'LogPatternAnalysis';
  tableRowId: string;
  expected: {
    queryBar: string;
    totalDocCount: number;
  };
}

interface TestDataExpectedPrompt {
  prompt: 'empty' | 'change-point';
  promptFromEs96?: 'empty' | 'change-point';
}

interface TestDataExpectedWithSampleProbability extends TestDataExpectedPrompt {
  totalDocCountFormatted: string;
  globalState: object;
  appState: object;
  sampleProbabilityFormatted: string;
  fieldSelectorPopover: string[];
}

export function isTestDataExpectedWithSampleProbability(
  arg: unknown
): arg is TestDataExpectedWithSampleProbability {
  return isPopulatedObject(arg, ['sampleProbabilityFormatted']);
}

interface TestDataExpectedWithoutSampleProbability extends TestDataExpectedPrompt {
  totalDocCountFormatted: string;
  globalState: object;
  appState: object;
  analysisGroupsTable: Array<{ group: string; docCount: string }>;
  filteredAnalysisGroupsTable?: Array<{ group: string; docCount: string }>;
  analysisTable: Array<{
    fieldName: string;
    fieldValue: string;
    logRate: string;
    pValue?: string;
    impact: string;
  }>;
  columnSelectorPopover: string[];
  fieldSelectorPopover: string[];
}

export interface TestData {
  suiteTitle: string;
  analysisType: LogRateAnalysisType;
  autoRun: boolean;
  autoRunFromEs96?: boolean;
  dataGenerator: LogRateAnalysisDataGenerator;
  isSavedSearch?: boolean;
  sourceIndexOrSavedSearch: string;
  rowsPerPage?: 10 | 25 | 50;
  brushBaselineTargetTimestamp?: number;
  brushDeviationTargetTimestamp?: number;
  brushIntervalFactor: number;
  chartClickCoordinates: [number, number];
  columnSelectorSearch: string;
  fieldSelectorSearch: string;
  fieldSelectorApplyAvailable: boolean;
  query?: string;
  editedQuery?: string;
  action?: TestDataTableActionLogPatternAnalysis;
  expected: TestDataExpectedWithSampleProbability | TestDataExpectedWithoutSampleProbability;
}
