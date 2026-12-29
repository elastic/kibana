/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Readable } from 'stream';
import type { IRouter } from '@kbn/core/server';
import { kibanaResponseFactory } from '@kbn/core/server';
import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { RouteDependencies } from '../types';
import type { InternalStartServices } from '../../services';
import { chatFileRoutePath } from '../../../common/chat_files';
import type { getReadableChatFile } from '../../services/attachments/get_readable_chat_file';
import { registerChatFileRoutes } from './chat_files';

jest.mock('../../services/attachments/get_readable_chat_file');

const ROUTE_PATH = chatFileRoutePath;
const mockGetReadableChatFile = jest.requireMock<{
  getReadableChatFile: jest.MockedFunction<typeof getReadableChatFile>;
}>('../../services/attachments/get_readable_chat_file').getReadableChatFile;

describe('Chat files route', () => {
  let routeHandler: (ctx: unknown, req: unknown, res: unknown) => Promise<any>;
  const fileService = { getById: jest.fn() };
  const conversationClient = { get: jest.fn() };
  const sessionUser = { username: 'bob', profile_uid: 'u_bob' };
  const getApiKey = jest.fn();
  let currentUser: { username: string; profile_uid?: string } = sessionUser;
  let principal: { type: string; apiKeyId?: string; variant?: string } | null = null;

  const createContext = () => ({
    licensing: Promise.resolve({
      license: { status: 'active', hasAtLeast: jest.fn().mockReturnValue(true) },
    }),
  });

  const createRequest = (query: { conversation_id?: string } = {}) =>
    httpServerMock.createKibanaRequest({
      method: 'get',
      path: ROUTE_PATH,
      params: { file_id: 'file-abc' },
      query,
    });

  beforeEach(() => {
    jest.clearAllMocks();
    currentUser = sessionUser;
    principal = null;

    const handlers: Record<string, any> = {};
    const router = {
      get: jest.fn().mockImplementation((config: { path: string }, handler: unknown) => {
        handlers[config.path] = handler;
      }),
    } as unknown as jest.Mocked<IRouter>;

    const coreSetup = {
      getStartServices: async () => [
        {
          security: { authc: { getCurrentUser: () => currentUser, getPrincipal: () => principal } },
          elasticsearch: {
            client: { asScoped: () => ({ asCurrentUser: { security: { getApiKey } } }) },
          },
        },
        { files: { fileServiceFactory: { asScoped: () => fileService } } },
      ],
    };
    const getInternalServices = () =>
      ({
        conversations: { getScopedClient: jest.fn().mockResolvedValue(conversationClient) },
      }) as unknown as InternalStartServices;

    registerChatFileRoutes({
      router,
      coreSetup,
      getInternalServices,
      logger: loggingSystemMock.createLogger(),
    } as unknown as RouteDependencies);

    routeHandler = handlers[ROUTE_PATH];
  });

  it('streams the file with no caching when the user may read it', async () => {
    mockGetReadableChatFile.mockResolvedValue({
      data: { name: 'shot', mimeType: 'image/png' },
      downloadContent: async () => Readable.from(Buffer.from('png')),
    } as unknown as Awaited<ReturnType<typeof getReadableChatFile>>);

    const response = await routeHandler(
      createContext(),
      createRequest({ conversation_id: 'c1' }),
      kibanaResponseFactory
    );

    expect(response.status).toBe(200);
    expect(response.options.headers).toEqual(
      expect.objectContaining({ 'content-type': 'image/png', 'cache-control': 'private, no-store' })
    );
    expect(mockGetReadableChatFile).toHaveBeenCalledWith({
      fileId: 'file-abc',
      conversationId: 'c1',
      fileService,
      getConversationClient: expect.any(Function),
      user: sessionUser,
    });
    const [{ getConversationClient }] = mockGetReadableChatFile.mock.calls[0];
    await expect(getConversationClient()).resolves.toBe(conversationClient);
  });

  it.each([
    ['adds the extension that Files keeps apart', 'doc', 'application/pdf', 'pdf', 'doc.pdf'],
    ['keeps an extension the name already has', 'shot.PNG', 'image/png', 'png', 'shot.PNG'],
    ['accepts another spelling of the extension', 'photo.jpg', 'image/jpeg', 'jpeg', 'photo.jpg'],
    ['keeps the name without a known extension', 'notes', undefined, undefined, 'notes'],
  ])('%s', async (_, name, mimeType, extension, expected) => {
    mockGetReadableChatFile.mockResolvedValue({
      data: { name, mimeType, extension },
      downloadContent: async () => Readable.from(Buffer.from('bytes')),
    } as unknown as Awaited<ReturnType<typeof getReadableChatFile>>);

    const response = await routeHandler(createContext(), createRequest(), kibanaResponseFactory);

    expect(response.options.headers['content-disposition']).toBe(
      `attachment; filename=${expected}`
    );
  });

  it('answers 404 when the user may not read the file', async () => {
    mockGetReadableChatFile.mockResolvedValue(undefined);

    const response = await routeHandler(createContext(), createRequest(), kibanaResponseFactory);

    expect(response.status).toBe(404);
    expect(response.payload).toEqual({ message: 'File not found' });
  });

  it('does not read the file when the user lookup fails', async () => {
    currentUser = { username: 'bob' };
    principal = { type: 'api_key', apiKeyId: 'key-1', variant: 'stack' };
    getApiKey.mockRejectedValue(new Error('ES unavailable'));

    const response = await routeHandler(createContext(), createRequest(), kibanaResponseFactory);

    expect(response.status).toBe(500);
    expect(mockGetReadableChatFile).not.toHaveBeenCalled();
  });
});
