/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import yazl from 'yazl';

export const createZip = (files: Record<string, string | Buffer>): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const zipFile = new yazl.ZipFile();
    for (const [path, content] of Object.entries(files)) {
      if (path.endsWith('/')) {
        zipFile.addEmptyDirectory(path);
      } else {
        zipFile.addBuffer(Buffer.isBuffer(content) ? content : Buffer.from(content), path);
      }
    }
    zipFile.end();
    const chunks: Buffer[] = [];
    zipFile.outputStream.on('data', (chunk: Buffer) => chunks.push(chunk));
    zipFile.outputStream.on('end', () => resolve(Buffer.concat(chunks)));
    zipFile.outputStream.on('error', reject);
  });

export const createCatalogZip = (
  files: Record<string, string | Buffer>,
  { packageName = 'kibana_connector_specs', version = '0.1.0' } = {}
): Promise<Buffer> => {
  const root = `${packageName}-${version}`;
  return createZip({
    [`${root}/manifest.yml`]: 'name: kibana_connector_specs',
    [`${root}/docs/README.md`]: '# readme',
    ...Object.fromEntries(
      Object.entries(files).map(([path, content]) => [
        `${root}/img/connector_catalog/${path}`,
        content,
      ])
    ),
  });
};
