/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import path from 'path';
import { Readable } from 'stream';
import type { ReadableStream as WebReadableStream } from 'stream/web';

import type { TypeOf } from '@kbn/config-schema';
import mime from 'mime-types';
import type { ResponseHeaders, HttpResponseOptions } from '@kbn/core/server';
import { sanitizeSvg } from '@kbn/content-sanitization';

import type { GetFileRequestSchema, FleetRequestHandler } from '../../types';
import { getFile, getInstallation } from '../../services/epm/packages';
import { getAsset } from '../../services/epm/archive/storage';
import { getBundledPackageByPkgKey } from '../../services/epm/packages/bundled_packages';
import { pkgToPkgKey } from '../../services/epm/registry';
import { unpackArchiveEntriesIntoMemory } from '../../services/epm/archive';
import { FleetError } from '../../errors';

const CACHE_CONTROL_10_MINUTES_HEADER: HttpResponseOptions['headers'] = {
  'cache-control': 'max-age=600',
};

// Allowed media types (by file extension) mapped to the canonical Content-Type header we serve.
// The type is derived from the requested file path only: values stored in the asset saved object
// or returned by the registry are never trusted nor echoed back.
// Note: `application/yaml` is kept for completeness but is not reachable via `mime.lookup`, as both
// `.yml` and `.yaml` resolve to `text/yaml`.
const ALLOWED_CONTENT_TYPES: Record<string, string> = {
  'image/svg+xml': 'image/svg+xml',
  'image/jpeg': 'image/jpeg',
  'image/png': 'image/png',
  'image/gif': 'image/gif',
  'application/json': 'application/json; charset=utf-8',
  'application/yaml': 'application/yaml',
  'text/plain': 'text/plain; charset=utf-8',
  'text/markdown': 'text/markdown; charset=utf-8',
  'text/yaml': 'text/yaml; charset=utf-8',
};

const SVG_MEDIA_TYPE = 'image/svg+xml';

interface ResolvedContentType {
  mediaType: string;
  header: string;
}

function resolveContentType(assetPath: string): ResolvedContentType {
  const mediaType = mime.lookup(path.extname(assetPath));
  const header = mediaType ? ALLOWED_CONTENT_TYPES[mediaType] : undefined;
  if (!mediaType || !header) {
    throw new FleetError(
      `File content type "${mediaType || 'unknown'}" is not allowed to be retrieved`,
      400
    );
  }
  return { mediaType, header };
}

function sanitize(mediaType: string, buffer: Buffer) {
  if (mediaType === SVG_MEDIA_TYPE) {
    return sanitizeSvg(buffer);
  }

  return buffer;
}

function buildHeaders({ mediaType, header }: ResolvedContentType): ResponseHeaders {
  return {
    ...CACHE_CONTROL_10_MINUTES_HEADER,
    'content-type': header,
    // SVG is the only scriptable allowed type: never render it as a document
    ...(mediaType === SVG_MEDIA_TYPE ? { 'content-disposition': 'attachment' } : {}),
  };
}

export const getFileHandler: FleetRequestHandler<
  TypeOf<typeof GetFileRequestSchema.params>
> = async (context, request, response) => {
  const { pkgName, pkgVersion, filePath } = request.params;
  const savedObjectsClient = (await context.fleet).internalSoClient;
  const assetPath = `${pkgName}-${pkgVersion}/${filePath}`;

  // Resolve (and validate) the content type from the file extension up front, so a disallowed
  // extension is rejected before the installation lookup, any saved-object read, bundled unpack
  // or registry fetch.
  const resolved = resolveContentType(assetPath);

  const installation = await getInstallation({ savedObjectsClient, pkgName });
  const isPackageInstalled = pkgVersion === installation?.version;

  if (isPackageInstalled) {
    const storedAsset = await getAsset({ savedObjectsClient, path: assetPath });

    if (!storedAsset) {
      return response.custom({
        body: `installed package file not found: ${filePath}`,
        statusCode: 404,
      });
    }

    let buffer = storedAsset.data_utf8
      ? Buffer.from(storedAsset.data_utf8, 'utf8')
      : Buffer.from(storedAsset.data_base64, 'base64');

    // @ts-expect-error upgrade typescript v5.9.3
    buffer = sanitize(resolved.mediaType, buffer);

    return response.custom({
      body: buffer,
      statusCode: 200,
      headers: buildHeaders(resolved),
    });
  }

  const bundledPackage = await getBundledPackageByPkgKey(
    pkgToPkgKey({ name: pkgName, version: pkgVersion })
  );
  if (bundledPackage) {
    const bufferEntries = await unpackArchiveEntriesIntoMemory(
      await bundledPackage.getBuffer(),
      'application/zip'
    );

    const fileBuffer = bufferEntries.find((entry) => entry.path === assetPath)?.buffer;

    if (!fileBuffer) {
      return response.custom({
        body: `bundled package file not found: ${filePath}`,
        statusCode: 404,
      });
    }

    // if storedAsset is not available, fileBuffer *must* be
    // b/c we error if we don't have at least one, and storedAsset is the least likely
    let buffer = fileBuffer;
    buffer = sanitize(resolved.mediaType, buffer);

    return response.custom({
      body: buffer,
      statusCode: 200,
      headers: buildHeaders(resolved),
    });
  } else {
    const registryResponse = await getFile(pkgName, pkgVersion, filePath);
    if (!registryResponse)
      return response.custom({
        body: {},
        statusCode: 400,
      });

    // SVG must be sanitized, so it cannot be streamed through as is.
    const body =
      resolved.mediaType === SVG_MEDIA_TYPE
        ? sanitize(resolved.mediaType, Buffer.from(await registryResponse.arrayBuffer()))
        : registryResponse.body
          ? Readable.fromWeb(registryResponse.body as WebReadableStream)
          : undefined;

    return response.custom({
      body,
      statusCode: registryResponse.status,
      headers: buildHeaders(resolved),
    });
  }
};
