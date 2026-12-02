/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import path from 'path';
import type { ConnectorSpec } from '../../../connector_spec';
import type { ManifestOperation } from '../manifest';
import { isNamedCall } from '../manifest';
import type { VendorApiFixtures } from '../record/fixtures';
import { vendorApiFixturesSchema } from '../record/fixtures';
import { FIXTURES, SILENT_LOG, loadVendorSpecs, readOptional } from '../spec/load_vendor_specs';
import type { ResponseCheckMode, ResponseHandlingFinding } from './check_response_handling';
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
  modes,
}: {
  readonly connector: ConnectorSpec;
  /** The connector's `vendor_api` folder. */
  readonly directory: string;
  readonly modes?: readonly ResponseCheckMode[];
}): Promise<ResponseHandlingFinding[]> => {
  const { manifest, specs, pagination } = await loadVendorSpecs({
    directory,
    fetchText: offline,
    log: SILENT_LOG,
  });
  const fixturesText = await readOptional(path.join(directory, FIXTURES));
  const fixtures: VendorApiFixtures = fixturesText
    ? vendorApiFixturesSchema.parse(JSON.parse(fixturesText))
    : {};
  const preferredOperations = Object.values(manifest.operations)
    .flat()
    .filter((call): call is ManifestOperation => !isNamedCall(call));
  return checkResponseHandling({
    connector,
    specs,
    fixtures,
    pagination,
    preferredOperations,
    modes,
  });
};
