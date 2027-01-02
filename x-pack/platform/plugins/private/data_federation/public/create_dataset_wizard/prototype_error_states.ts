/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * PROTOTYPE ONLY. Mock load errors for the dataset wizard's inferred schema import and previews,
 * triggered from the "Simulate errors" menu in the app header (`prototype_error_menu.ts`) and
 * rendered by `prototype_error_prompt.tsx`. Delete these three files, their usages and
 * `simulatedErrorStrings` to remove the prototype.
 *
 * A simulated error keeps failing for as long as it is selected in the menu, so refreshing
 * only succeeds once "No error" is chosen.
 */

import { getFormatDisplayLabel } from './define_step/fields/format_select';
import { simulatedErrorStrings } from './create_dataset_wizard_i18n';
import type { EsErrorDetails } from './es_error_details';
import type { DatasetWizardStepId } from './types';

export type SimulatedErrorId =
  | 'no_data'
  | 'access_denied'
  | 'unreachable'
  | 'parse_error'
  | 'unknown';

export type SimulatedErrorScenario = 'none' | SimulatedErrorId;

export type SimulatedErrorActionId =
  | 'edit_data_source'
  | 'check_dataset_path'
  | 'review_file_settings';

/** State owned by the wizard page and handed down to the steps that can fail to load. */
export interface SimulatedErrorControls {
  scenario: SimulatedErrorScenario;
  /** Sends the user back to the step where the cause can be fixed. */
  onNavigate: (stepId: DatasetWizardStepId) => void;
}

/** An error the way Elasticsearch returns it when an ES|QL query reads an external dataset. */
export type SimulatedEsError = EsErrorDetails & { type: string; status: number };

export interface SimulatedErrorContent {
  title: string;
  /** The Elasticsearch error: its reason is the message. */
  esError: SimulatedEsError;
  /** Shows the "Check data source permissions" docs link. */
  hasPermissionsLink?: boolean;
  actions: SimulatedErrorActionId[];
}

export interface SimulatedErrorDefinition {
  id: SimulatedErrorId;
  /** No data and access denied are states rather than failures, so they get a neutral look. */
  isDanger: boolean;
  iconType: string;
  getContent: (format: string) => SimulatedErrorContent;
}

/** How long a simulated attempt takes, so a retry visibly re-runs. */
export const SIMULATED_ERROR_DELAY_MS = 500;

/** Where each action takes the user. */
export const SIMULATED_ERROR_ACTION_STEP: Record<SimulatedErrorActionId, DatasetWizardStepId> = {
  edit_data_source: 'dataset',
  check_dataset_path: 'dataset',
  review_file_settings: 'settings',
};

const getFormatName = (format: string): string =>
  format ? getFormatDisplayLabel(format) : simulatedErrorStrings.selectedFormat;

const BUCKET = 'acme-logs';
const S3_HOST = `${BUCKET}.s3.eu-west-1.amazonaws.com`;

/** The path the simulated dataset reads: every file of the selected format under a prefix. */
const getDatasetPath = (format: string): string =>
  `s3://${BUCKET}/web/*${format ? `.${format}` : ''}`;

/** A file of the dataset that fails to parse. */
const getFilePath = (format: string, fileName: string): string =>
  `s3://${BUCKET}/web/${fileName}.${format}`;

/**
 * Messages as Elasticsearch returns them. The reasons follow the formats of the ES|QL
 * `verification_exception` ("Found 1 problem" + `line 1:6:`), the AWS SDK for Java S3 errors that
 * Elasticsearch passes on, the Jackson (NDJSON) and parquet-mr (Parquet) parse failures. The
 * exception types are Elasticsearch's own snake_case names of the Java exception classes.
 */
const getNoDataError = (format: string): SimulatedEsError => ({
  status: 400,
  type: 'verification_exception',
  reason: `Found 1 problem\nline 1:6: Unknown index [${getDatasetPath(format)}]`,
});

const ACCESS_DENIED_ERROR: SimulatedEsError = {
  status: 403,
  type: 'security_exception',
  reason:
    `Failed to list objects under [s3://${BUCKET}/web/]: Access Denied (Service: Amazon S3; ` +
    'Status Code: 403; Error Code: AccessDenied; Request ID: 3F2B8E7C1D4A9056; ' +
    'S3 Extended Request ID: Zk3hT0c1y8mQ2nVw5Rj7LsXa9PdUe4YbN6oKfG1iHq0TvCr8MwJxAzB3Dl2EuSyI=; ' +
    'Proxy: null)',
};

const UNREACHABLE_ERROR: SimulatedEsError = {
  status: 500,
  type: 'sdk_client_exception',
  reason:
    `Unable to execute HTTP request: Connect to ${S3_HOST}:443 ` +
    `[${S3_HOST}/52.218.116.58] failed: connect timed out`,
};

const getParseError = (format: string): SimulatedEsError => {
  switch (format) {
    case 'tsv':
      return {
        status: 400,
        type: 'illegal_argument_exception',
        reason: `Failed to parse [${getFilePath(
          'tsv',
          '2026-01-14'
        )}]: line 4 has 7 fields but the header has 6`,
      };
    case 'ndjson':
      return {
        status: 400,
        type: 'illegal_argument_exception',
        reason:
          `Failed to parse [${getFilePath('ndjson', 'events')}] at line 12: ` +
          "Unexpected character ('}' (code 125)): was expecting double-quote to start field name\n" +
          ' at [Source: REDACTED (`StreamReadFeature.INCLUDE_SOURCE_IN_LOCATION` disabled); line: 12, column: 31]',
      };
    case 'parquet': {
      const file = getFilePath('parquet', 'part-0001');
      return {
        status: 400,
        type: 'illegal_argument_exception',
        reason:
          `Failed to read [${file}]: ${file} is not a Parquet file. ` +
          'Expected magic number at tail [80, 65, 82, 49] but found [10, 125, 10, 125]',
      };
    }
    default:
      return {
        status: 400,
        type: 'illegal_argument_exception',
        reason: `Failed to parse [${getFilePath(
          'csv',
          '2026-01-14'
        )}]: line 4 has 7 fields but the header has 6`,
      };
  }
};

const getUnknownError = (format: string): SimulatedEsError => ({
  status: 500,
  type: 'illegal_state_exception',
  reason: `unexpected state while reading external source [${getDatasetPath(format)}]`,
});

export const SIMULATED_ERRORS: Record<SimulatedErrorId, SimulatedErrorDefinition> = {
  no_data: {
    id: 'no_data',
    isDanger: false,
    iconType: 'magnify',
    getContent: (format) => ({
      title: simulatedErrorStrings.noDataTitle,
      esError: getNoDataError(format),
      actions: ['check_dataset_path'],
    }),
  },
  access_denied: {
    id: 'access_denied',
    isDanger: false,
    iconType: 'lock',
    getContent: () => ({
      title: simulatedErrorStrings.accessDeniedTitle,
      esError: ACCESS_DENIED_ERROR,
      hasPermissionsLink: true,
      actions: ['edit_data_source'],
    }),
  },
  unreachable: {
    id: 'unreachable',
    isDanger: true,
    iconType: 'error',
    getContent: () => ({
      title: simulatedErrorStrings.unreachableTitle,
      esError: UNREACHABLE_ERROR,
      actions: ['edit_data_source'],
    }),
  },
  parse_error: {
    id: 'parse_error',
    isDanger: true,
    iconType: 'error',
    getContent: (format) => ({
      title: simulatedErrorStrings.parseErrorTitle(getFormatName(format)),
      esError: getParseError(format),
      actions: ['review_file_settings'],
    }),
  },
  unknown: {
    id: 'unknown',
    isDanger: true,
    iconType: 'error',
    getContent: (format) => ({
      title: simulatedErrorStrings.unknownTitle,
      esError: getUnknownError(format),
      actions: [],
    }),
  },
};

export const isSimulatedError = (scenario: SimulatedErrorScenario): scenario is SimulatedErrorId =>
  scenario !== 'none';
