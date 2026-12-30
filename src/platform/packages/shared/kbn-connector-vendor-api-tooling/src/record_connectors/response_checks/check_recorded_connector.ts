/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '@kbn/connector-specs';
import { preferredOperationsOf } from '../../shared/common/manifest';
import { readFixtures } from '../../shared/common/fixtures';
import { offlineFetch, SILENT_LOG } from '../../shared/common/vendor_api_files';
import { loadVendorSpecs } from '../../shared/spec/load_vendor_specs';
import type { ResponseHandlingFinding } from './response_findings';
import { checkResponseHandling } from './check_response_handling';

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
    fetchText: offlineFetch('response checks run offline from the committed snapshots'),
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
