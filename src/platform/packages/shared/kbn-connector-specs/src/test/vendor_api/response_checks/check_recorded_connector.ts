/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../../connector_spec';
import { preferredOperationsOf } from '../common/manifest';
import { readFixtures } from '../record/fixtures';
import { SILENT_LOG, loadVendorSpecs } from '../spec/load_vendor_specs';
import type { ResponseHandlingFinding } from './check_response_handling';
import { checkResponseHandling } from './check_response_handling';

const offline = async (url: string): Promise<string> => {
  throw new Error(`${url} has no snapshot, and response checks run offline`);
};

/**
 * Checks how a connector's handlers handle boundary, paginated and error responses, against the
 * committed snapshots, overlay, pagination descriptors and fixtures in its `vendor_api` folder.
 */
export const checkRecordedConnector = async ({
  connector,
  directory,
}: {
  readonly connector: ConnectorSpec;
  /** The connector's `vendor_api` folder. */
  readonly directory: string;
}): Promise<ResponseHandlingFinding[]> => {
  const { manifest, specs, pagination } = await loadVendorSpecs({
    directory,
    fetchText: offline,
    log: SILENT_LOG,
  });
  return checkResponseHandling({
    connector,
    specs,
    fixtures: await readFixtures(directory),
    pagination,
    preferredOperations: preferredOperationsOf(manifest),
  });
};
