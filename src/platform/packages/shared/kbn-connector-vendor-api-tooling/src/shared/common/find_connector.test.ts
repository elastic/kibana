/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import path from 'path';
import { CONNECTOR_SPECS_SRC, findConnector, findVendorApiDirectory } from './find_connector';

describe('findConnector', () => {
  it('finds a connector by id, the vendor_api folder next to it and the module exporting it', async () => {
    const { connector, directory, specModule } = await findConnector('datadog');

    expect(connector.metadata.id).toBe('.datadog');
    expect(directory).toBe(path.join(CONNECTOR_SPECS_SRC, 'specs/datadog/vendor_api'));
    expect(specModule).toBe(path.join(CONNECTOR_SPECS_SRC, 'specs/datadog/datadog'));
  });

  it('finds connectors that all_specs.ts re-exports by name', async () => {
    const { connector } = await findConnector('threatq');

    expect(connector.metadata.id).toBe('.threatq');
  });

  it('fails for an unknown id', async () => {
    await expect(findConnector('.nope')).rejects.toThrow('metadata.id ".nope"');
  });
});

describe('findVendorApiDirectory', () => {
  const specs = path.join(CONNECTOR_SPECS_SRC, 'specs');

  it('finds the folder of a connector that exists', async () => {
    expect(await findVendorApiDirectory('.datadog')).toBe(path.join(specs, 'datadog/vendor_api'));
  });

  it('names the folder of a connector that is not written yet after its id', async () => {
    expect(await findVendorApiDirectory('acme-widgets')).toBe(
      path.join(specs, 'acme_widgets/vendor_api')
    );
  });

  it('refuses ids that could not name a connector', async () => {
    await expect(findVendorApiDirectory('../datadog')).rejects.toThrow('not a connector id');
  });
});
