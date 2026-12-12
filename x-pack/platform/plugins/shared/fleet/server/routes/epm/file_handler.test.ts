/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Readable } from 'stream';

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-mocks';

import { getBundledPackageByPkgKey } from '../../services/epm/packages/bundled_packages';
import { getFile, getInstallation } from '../../services/epm/packages/get';
import type { FleetRequestHandlerContext } from '../..';
import { appContextService } from '../../services';
import { unpackArchiveEntriesIntoMemory } from '../../services/epm/archive';
import { getAsset } from '../../services/epm/archive/storage';

import { getFileHandler } from './file_handler';

jest.mock('../../services/app_context');
jest.mock('../../services/epm/archive');
jest.mock('../../services/epm/archive/storage');
jest.mock('../../services/epm/packages/bundled_packages');
jest.mock('../../services/epm/packages/get');

const mockedGetBundledPackageByPkgKey = jest.mocked(getBundledPackageByPkgKey);
const mockedGetInstallation = jest.mocked(getInstallation);
const mockedGetFile = jest.mocked(getFile);
const mockedUnpackBufferEntries = jest.mocked(unpackArchiveEntriesIntoMemory);
const mockedGetAsset = jest.mocked(getAsset);

const readBody = async (body: Readable): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of body) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString();
};

function mockContext() {
  const mockSavedObjectsClient = savedObjectsClientMock.create();
  const mockElasticsearchClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
  return {
    fleet: {
      internalSOClient: async () => mockSavedObjectsClient,
    },
    core: {
      savedObjects: {
        client: mockSavedObjectsClient,
      },
      elasticsearch: {
        client: {
          asInternalUser: mockElasticsearchClient,
        },
      },
    },
  } as unknown as FleetRequestHandlerContext;
}

describe('getFileHandler', () => {
  beforeEach(() => {
    const logger = loggingSystemMock.createLogger();
    jest.mocked(appContextService).getLogger.mockReturnValue(logger);
    mockedGetBundledPackageByPkgKey.mockReset();
    mockedUnpackBufferEntries.mockReset();
    mockedGetFile.mockReset();
    mockedGetInstallation.mockReset();
    mockedGetAsset.mockReset();
  });

  it('should return the file for bundled package and an existing file', async () => {
    mockedGetBundledPackageByPkgKey.mockResolvedValue({
      getBuffer: () => Promise.resolve(),
    } as any);
    const request = httpServerMock.createKibanaRequest({
      params: {
        pkgName: 'test',
        pkgVersion: '1.0.0',
        filePath: 'README.md',
      },
    });
    const buffer = Buffer.from(`TEST`);
    mockedUnpackBufferEntries.mockResolvedValue([
      {
        path: 'test-1.0.0/README.md',
        buffer,
      },
    ]);
    const response = httpServerMock.createResponseFactory();
    const context = mockContext();
    await getFileHandler(context, request, response);

    expect(response.custom).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 200,
        body: buffer,
        headers: expect.objectContaining({
          'content-type': 'text/markdown; charset=utf-8',
        }),
      })
    );
  });

  it('should sanitize the file for bundled package and an existing file', async () => {
    mockedGetBundledPackageByPkgKey.mockResolvedValue({
      getBuffer: () => Promise.resolve(),
    } as any);
    const request = httpServerMock.createKibanaRequest({
      params: {
        pkgName: 'test',
        pkgVersion: '1.0.0',
        filePath: 'README.svg',
      },
    });
    const buffer = Buffer.from(
      `<svg width="100" height="100">
<script>alert("bad")</script>
<style>body { background: red; }</style>
<iframe src="https://evil.com"></iframe>
<object data="evil.swf"></object>
<form action="https://evil.com"><input type="text" /></form>
<foreignObject height="1" width="1"><div>XSS</div></foreignObject>
<circle cx="50" cy="50" r="40"/>
<rect x="50" y="50" width="50" height="50"/>
</svg>`
    );
    mockedUnpackBufferEntries.mockResolvedValue([
      {
        path: 'test-1.0.0/README.svg',
        buffer,
      },
    ]);
    const response = httpServerMock.createResponseFactory();
    const context = mockContext();
    await getFileHandler(context, request, response);

    expect(response.custom).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 200,
        headers: expect.objectContaining({
          'content-type': 'image/svg+xml',
          'content-disposition': 'attachment',
        }),
      })
    );

    expect(response.custom.mock.calls[0][0].body?.toString().replace(/(\n)/g, '')).toEqual(
      `<svg width="100" height="100"><circle cx="50" cy="50" r="40"></circle><rect x="50" y="50" width="50" height="50"></rect></svg>`
    );
  });

  it('should throw if the file is not supported for bundled package and an existing file', async () => {
    mockedGetBundledPackageByPkgKey.mockResolvedValue({
      getBuffer: () => Promise.resolve(),
    } as any);
    const request = httpServerMock.createKibanaRequest({
      params: {
        pkgName: 'test',
        pkgVersion: '1.0.0',
        filePath: 'test.zip',
      },
    });
    const buffer = Buffer.from(`TEST`);
    mockedUnpackBufferEntries.mockResolvedValue([
      {
        path: 'test-1.0.0/test.zip',
        buffer,
      },
    ]);
    const response = httpServerMock.createResponseFactory();
    const context = mockContext();
    await expect(getFileHandler(context, request, response)).rejects.toThrow(
      /File content type "application\/zip" is not allowed to be retrieved/
    );
  });

  it('should a 404 for bundled package with a non existing file', async () => {
    mockedGetBundledPackageByPkgKey.mockResolvedValue({
      getBuffer: () => Promise.resolve(),
    } as any);
    const request = httpServerMock.createKibanaRequest({
      params: {
        pkgName: 'test',
        pkgVersion: '1.0.0',
        filePath: 'idonotexists.md',
      },
    });
    mockedUnpackBufferEntries.mockResolvedValue([
      {
        path: 'test-1.0.0/README.md',
        buffer: Buffer.from(`TEST`),
      },
    ]);
    const response = httpServerMock.createResponseFactory();
    const context = mockContext();
    await getFileHandler(context, request, response);

    expect(response.custom).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 404,
        body: 'bundled package file not found: idonotexists.md',
      })
    );
  });

  it('should proxy registry 200 for non bundled and non installed package', async () => {
    const request = httpServerMock.createKibanaRequest({
      params: {
        pkgName: 'test',
        pkgVersion: '1.0.0',
        filePath: 'idonotexists.md',
      },
    });
    const response = httpServerMock.createResponseFactory();
    const context = mockContext();

    mockedGetFile.mockResolvedValue(
      new Response('test', {
        status: 200,
        headers: { 'content-type': 'text/markdown' },
      })
    );

    await getFileHandler(context, request, response);

    expect(response.custom).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 200,
        headers: expect.objectContaining({
          'content-type': 'text/markdown; charset=utf-8',
        }),
      })
    );
    const { body } = response.custom.mock.calls[0][0];
    expect(body).toBeInstanceOf(Readable);
    expect(await readBody(body as Readable)).toEqual('test');
  });

  it('should proxy registry 404 for non bundled and non installed package', async () => {
    const request = httpServerMock.createKibanaRequest({
      params: {
        pkgName: 'test',
        pkgVersion: '1.0.0',
        filePath: 'idonotexists.md',
      },
    });
    const response = httpServerMock.createResponseFactory();
    const context = mockContext();

    mockedGetFile.mockResolvedValue(
      new Response('not found', {
        status: 404,
        headers: { 'content-type': 'text/plain' },
      })
    );

    await getFileHandler(context, request, response);

    expect(response.custom).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 404,
        headers: expect.objectContaining({
          'content-type': 'text/markdown; charset=utf-8',
        }),
      })
    );
    const { body } = response.custom.mock.calls[0][0];
    expect(body).toBeInstanceOf(Readable);
    expect(await readBody(body as Readable)).toEqual('not found');
  });

  it('should return the file from installation for installed package', async () => {
    const request = httpServerMock.createKibanaRequest({
      params: {
        pkgName: 'test',
        pkgVersion: '1.0.0',
        filePath: 'README.md',
      },
    });
    const response = httpServerMock.createResponseFactory();
    const context = mockContext();

    mockedGetInstallation.mockResolvedValue({ version: '1.0.0' } as any);
    mockedGetAsset.mockResolvedValue({
      asset_path: '/test/1.0.0/README.md',
      data_utf8: 'test',
      data_base64: '',
      media_type: 'text/markdown; charset=utf-8',
      package_name: 'test',
      package_version: '1.0.0',
      install_source: 'registry',
    });

    await getFileHandler(context, request, response);

    expect(response.custom).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 200,
        headers: expect.objectContaining({
          'content-type': 'text/markdown; charset=utf-8',
        }),
      })
    );
  });

  it('should sanitize the file from installation for installed package', async () => {
    const request = httpServerMock.createKibanaRequest({
      params: {
        pkgName: 'test',
        pkgVersion: '1.0.0',
        filePath: 'test.svg',
      },
    });
    const response = httpServerMock.createResponseFactory();
    const context = mockContext();

    mockedGetInstallation.mockResolvedValue({ version: '1.0.0' } as any);
    mockedGetAsset.mockResolvedValue({
      asset_path: '/test/1.0.0/test.svg',
      data_utf8: `<svg width="100" height="100">
<script>alert("bad")</script>
<style>body { background: red; }</style>
<iframe src="https://evil.com"></iframe>
<object data="evil.swf"></object>
<form action="https://evil.com"><input type="text" /></form>
<foreignObject height="1" width="1"><div>XSS</div></foreignObject>
<circle cx="50" cy="50" r="40"/>
<rect x="50" y="50" width="50" height="50"/>
</svg>`,
      data_base64: '',
      media_type: 'image/svg+xml',
      package_name: 'test',
      package_version: '1.0.0',
      install_source: 'registry',
    });

    await getFileHandler(context, request, response);

    expect(response.custom).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 200,
        headers: expect.objectContaining({
          'content-type': 'image/svg+xml',
          'content-disposition': 'attachment',
        }),
      })
    );

    expect(response.custom.mock.calls[0][0].body?.toString().replace(/(\n)/g, '')).toEqual(
      `<svg width="100" height="100"><circle cx="50" cy="50" r="40"></circle><rect x="50" y="50" width="50" height="50"></rect></svg>`
    );
  });

  it('should throw if the file is not a supported extension for installed package', async () => {
    const request = httpServerMock.createKibanaRequest({
      params: {
        pkgName: 'test',
        pkgVersion: '1.0.0',
        filePath: 'test.zip',
      },
    });
    const response = httpServerMock.createResponseFactory();
    const context = mockContext();

    mockedGetInstallation.mockResolvedValue({ version: '1.0.0' } as any);
    mockedGetAsset.mockResolvedValue({
      asset_path: '/test/1.0.0/test.zip',
      data_utf8: 'test',
      data_base64: '',
      media_type: 'application/zip',
      package_name: 'test',
      package_version: '1.0.0',
      install_source: 'registry',
    });

    await expect(getFileHandler(context, request, response)).rejects.toThrow(
      /File content type "application\/zip" is not allowed to be retrieved/
    );
  });

  it('should a 404 if the file from installation do not exists for installed package', async () => {
    const request = httpServerMock.createKibanaRequest({
      params: {
        pkgName: 'test',
        pkgVersion: '1.0.0',
        filePath: 'README.md',
      },
    });
    const response = httpServerMock.createResponseFactory();
    const context = mockContext();

    mockedGetInstallation.mockResolvedValue({ version: '1.0.0' } as any);
    await getFileHandler(context, request, response);

    expect(response.custom).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 404,
        body: 'installed package file not found: README.md',
      })
    );
  });

  describe('untrusted stored media_type', () => {
    const installed = (assetPath: string, mediaType: string, data = 'test') => {
      mockedGetInstallation.mockResolvedValue({ version: '1.0.0' } as any);
      mockedGetAsset.mockResolvedValue({
        asset_path: `/test/1.0.0/${assetPath}`,
        data_utf8: data,
        data_base64: '',
        media_type: mediaType,
        package_name: 'test',
        package_version: '1.0.0',
        install_source: 'registry',
      });
    };
    const call = async (filePath: string) => {
      const request = httpServerMock.createKibanaRequest({
        params: { pkgName: 'test', pkgVersion: '1.0.0', filePath },
      });
      const response = httpServerMock.createResponseFactory();
      await getFileHandler(mockContext(), request, response);
      return response;
    };

    it('sanitizes SVG even when the stored media_type carries parameters', async () => {
      installed(
        'test.svg',
        'image/svg+xml; charset=utf-8',
        '<svg><script href="/x.js"></script><circle cx="1" cy="1" r="1"/></svg>'
      );
      const response = await call('test.svg');
      const arg = response.custom.mock.calls[0][0];
      expect(arg.headers).toEqual(
        expect.objectContaining({
          'content-type': 'image/svg+xml',
          'content-disposition': 'attachment',
        })
      );
      expect(arg.body?.toString()).not.toContain('script');
    });

    it('never echoes the stored media_type as content-type', async () => {
      installed('test.png', 'image/png;x=,text/javascript');
      const response = await call('test.png');
      expect(response.custom.mock.calls[0][0].headers).toEqual(
        expect.objectContaining({ 'content-type': 'image/png' })
      );
    });

    it('derives the type from the file extension, not the stored media_type', async () => {
      installed('test.js', 'image/png');
      await expect(call('test.js')).rejects.toThrow(/is not allowed to be retrieved/);
    });
  });

  it('should sanitize SVG proxied from the registry and ignore its content-type', async () => {
    const response = httpServerMock.createResponseFactory();
    mockedGetFile.mockResolvedValue({
      status: 200,
      arrayBuffer: async () =>
        Buffer.from('<svg><script>alert(1)</script><circle cx="1" cy="1" r="1"/></svg>'),
      headers: new Headers({ 'content-type': 'text/html' }),
    } as any);

    await getFileHandler(
      mockContext(),
      httpServerMock.createKibanaRequest({
        params: { pkgName: 'test', pkgVersion: '1.0.0', filePath: 'img/a.svg' },
      }),
      response
    );

    const arg = response.custom.mock.calls[0][0];
    expect(arg.headers).toEqual(expect.objectContaining({ 'content-type': 'image/svg+xml' }));
    expect(arg.body?.toString()).not.toContain('script');
  });

  it('should sanitize a registry SVG even on a non-2xx response', async () => {
    const response = httpServerMock.createResponseFactory();
    mockedGetFile.mockResolvedValue({
      status: 404,
      arrayBuffer: async () =>
        Buffer.from('<svg><script>alert(1)</script><circle cx="1" cy="1" r="1"/></svg>'),
      headers: new Headers({ 'content-type': 'text/html' }),
    } as any);

    await getFileHandler(
      mockContext(),
      httpServerMock.createKibanaRequest({
        params: { pkgName: 'test', pkgVersion: '1.0.0', filePath: 'img/a.svg' },
      }),
      response
    );

    const arg = response.custom.mock.calls[0][0];
    expect(arg.statusCode).toEqual(404);
    expect(arg.headers).toEqual(expect.objectContaining({ 'content-type': 'image/svg+xml' }));
    expect(arg.body?.toString()).not.toContain('script');
  });
});
