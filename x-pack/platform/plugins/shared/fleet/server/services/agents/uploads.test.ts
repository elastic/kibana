/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';

import { AGENT_ACTIONS_INDEX, AGENT_ACTIONS_RESULTS_INDEX } from '../../../common';
import { FILE_STORAGE_METADATA_AGENT_INDEX } from '../../constants';

import { appContextService } from '../app_context';
import { createAppContextStartContractMock } from '../../mocks';

import { deleteAgentUploadFile, getAgentIdForUploadFile, getAgentUploads } from './uploads';
import {
  AGENT_ACTIONS_FIXTURES,
  AGENT_ACTIONS_RESULTS_FIXTURES,
  FILES_METADATA_BY_ACTION_ID,
} from './uploads.test_fixtures';

describe('getAgentUploads', () => {
  const esClient = {} as ElasticsearchClient;

  beforeAll(async () => {
    appContextService.start(createAppContextStartContractMock());
  });

  afterAll(() => {
    appContextService.stop();
  });

  it('should return right list of files', async () => {
    esClient.search = jest.fn().mockImplementation(({ index, query }) => {
      if (index === AGENT_ACTIONS_INDEX) {
        return { hits: { hits: AGENT_ACTIONS_FIXTURES } };
      }

      if (index === AGENT_ACTIONS_RESULTS_INDEX) {
        return { hits: { hits: AGENT_ACTIONS_RESULTS_FIXTURES } };
      }

      if (index === FILE_STORAGE_METADATA_AGENT_INDEX) {
        const actionId = query.bool.filter.bool.must[1].term.action_id as string;
        if (FILES_METADATA_BY_ACTION_ID[actionId]) {
          return { hits: { hits: [FILES_METADATA_BY_ACTION_ID[actionId]] } };
        } else {
          return { hits: { hits: [] } };
        }
      }
    });

    const response = await getAgentUploads(esClient, 'agent-1');
    expect(response.length).toBe(7);
    expect(response.filter((i) => i.status === 'DELETED').length).toBe(0);
    response.forEach((item) => {
      expect(item.name).toBeDefined();
      if (item.status === 'READY') {
        expect(item.name).toEqual(`${item.id}.zip`);
      } else {
        expect(item.name).toMatch(new RegExp(`^elastic-agent-diagnostics-.*\.zip$`));
      }
    });
    expect(response.map(({ createTime, name, ...rest }) => rest)).toMatchSnapshot();
  });

  describe('status of unfinished files', () => {
    const mockSearch = (expiration: string, fileStatus?: string, error?: string) => {
      esClient.search = jest.fn().mockImplementation(({ index }) => {
        if (index === AGENT_ACTIONS_INDEX) {
          return {
            hits: {
              hits: [
                {
                  _source: {
                    action_id: 'action-1',
                    '@timestamp': new Date(Date.now() - 4 * 3600 * 1000).toISOString(),
                    expiration,
                  },
                },
              ],
            },
          };
        }
        if (index === AGENT_ACTIONS_RESULTS_INDEX) {
          return {
            hits: { hits: error ? [{ _source: { action_id: 'action-1', error } }] : [] },
          };
        }
        if (index === FILE_STORAGE_METADATA_AGENT_INDEX) {
          return {
            hits: {
              hits: [
                {
                  _id: 'file-1',
                  _source: {
                    action_id: 'action-1',
                    file: { name: 'file.zip', Status: fileStatus },
                  },
                },
              ].slice(0, fileStatus ? 1 : 0),
            },
          };
        }
      });
    };
    const expired = () => new Date(Date.now() - 3600 * 1000).toISOString();
    const notExpired = () => new Date(Date.now() + 3600 * 1000).toISOString();

    it.each(['AWAITING_UPLOAD', 'UPLOADING'])(
      'should report %s as EXPIRED when the action has expired',
      async (fileStatus) => {
        mockSearch(expired(), fileStatus);
        const response = await getAgentUploads(esClient, 'agent-1');
        expect(response.map((i) => i.status)).toEqual(['EXPIRED']);
      }
    );

    it.each(['AWAITING_UPLOAD', 'UPLOADING'])(
      'should keep %s when the action has not expired',
      async (fileStatus) => {
        mockSearch(notExpired(), fileStatus);
        const response = await getAgentUploads(esClient, 'agent-1');
        expect(response.map((i) => i.status)).toEqual([fileStatus]);
      }
    );

    it('should keep READY when the action has expired', async () => {
      mockSearch(expired(), 'READY');
      const response = await getAgentUploads(esClient, 'agent-1');
      expect(response.map((i) => i.status)).toEqual(['READY']);
    });

    it('should keep UPLOAD_ERROR when the action has expired', async () => {
      mockSearch(expired(), 'UPLOAD_ERROR');
      const response = await getAgentUploads(esClient, 'agent-1');
      expect(response.map((i) => i.status)).toEqual(['UPLOAD_ERROR']);
    });

    it('should report EXPIRED when the action has expired and there is no file', async () => {
      mockSearch(expired());
      const response = await getAgentUploads(esClient, 'agent-1');
      expect(response.map((i) => i.status)).toEqual(['EXPIRED']);
    });

    it.each(['AWAITING_UPLOAD', 'UPLOADING'])(
      'should report FAILED with the error when an expired action with a %s file has an error',
      async (fileStatus) => {
        mockSearch(expired(), fileStatus, 'agent failed');
        const response = await getAgentUploads(esClient, 'agent-1');
        expect(response.map((i) => [i.status, i.error])).toEqual([['FAILED', 'agent failed']]);
      }
    );

    it.each(['AWAITING_UPLOAD', 'UPLOADING'])(
      'should report FAILED when a non expired action with a %s file has an error',
      async (fileStatus) => {
        mockSearch(notExpired(), fileStatus, 'agent failed');
        const response = await getAgentUploads(esClient, 'agent-1');
        expect(response.map((i) => [i.status, i.error])).toEqual([['FAILED', 'agent failed']]);
      }
    );

    it('should report EXPIRED when an expired action with an error has no file', async () => {
      mockSearch(expired(), undefined, 'agent failed');
      const response = await getAgentUploads(esClient, 'agent-1');
      expect(response.map((i) => i.status)).toEqual(['EXPIRED']);
    });

    it('should report FAILED when a non expired action with an error has no file', async () => {
      mockSearch(notExpired(), undefined, 'agent failed');
      const response = await getAgentUploads(esClient, 'agent-1');
      expect(response.map((i) => i.status)).toEqual(['FAILED']);
    });
  });
});

describe('getAgentIdForUploadFile', () => {
  const esClient = {} as ElasticsearchClient;

  beforeAll(async () => {
    appContextService.start(createAppContextStartContractMock());
  });

  afterAll(() => {
    appContextService.stop();
  });

  it('should return the agent id from file metadata', async () => {
    esClient.search = jest.fn().mockResolvedValueOnce({
      hits: { hits: [{ _id: 'file-1', _source: { agent_id: 'agent-1' } }] },
    });

    const result = await getAgentIdForUploadFile(esClient, 'file-1');

    expect(result).toBe('agent-1');
    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        index: FILE_STORAGE_METADATA_AGENT_INDEX,
        query: { ids: { values: ['file-1'] } },
        _source: ['agent_id'],
      })
    );
  });

  it('should throw FleetNotFoundError when file is not found', async () => {
    esClient.search = jest.fn().mockResolvedValueOnce({ hits: { hits: [] } });

    await expect(getAgentIdForUploadFile(esClient, 'missing-file')).rejects.toThrow(
      'File missing-file not found'
    );
  });
});

describe('deleteAgentUploadFile', () => {
  const esClient = {} as ElasticsearchClient;
  const id = 'agent-upload-file-id';

  beforeAll(async () => {
    appContextService.start(createAppContextStartContractMock());
  });

  afterAll(() => {
    appContextService.stop();
  });

  describe('should return success', () => {
    it('if the file was deleted and metadata was updated normally', async () => {
      esClient.deleteByQuery = jest.fn().mockResolvedValueOnce({ deleted: 1 });
      esClient.updateByQuery = jest.fn().mockResolvedValueOnce({ total: 1 });
      const response = await deleteAgentUploadFile(esClient, id);
      expect(esClient.deleteByQuery).toHaveBeenCalledTimes(1);
      expect(esClient.updateByQuery).toHaveBeenCalledTimes(1);
      expect(response).toEqual({ id, deleted: true });
    });
    it('if no files needed to be deleted and metadata was updated normally', async () => {
      esClient.deleteByQuery = jest.fn().mockResolvedValueOnce({ total: 0 });
      esClient.updateByQuery = jest.fn().mockResolvedValueOnce({ total: 1 });
      const response = await deleteAgentUploadFile(esClient, id);
      expect(esClient.deleteByQuery).toHaveBeenCalledTimes(1);
      expect(esClient.updateByQuery).toHaveBeenCalledTimes(1);
      expect(response).toEqual({ id, deleted: true });
    });
  });

  describe('should throw an error', () => {
    it('if data file deletion failed due to ES client error', async () => {
      esClient.deleteByQuery = jest.fn().mockRejectedValueOnce(new Error('some es error'));
      esClient.updateByQuery = jest.fn();
      await expect(deleteAgentUploadFile(esClient, id)).rejects.toThrow('some es error');
      expect(esClient.deleteByQuery).toHaveBeenCalledTimes(1);
      expect(esClient.updateByQuery).not.toHaveBeenCalled();
    });
    it('if data file deletion failed due to no files deleted', async () => {
      esClient.deleteByQuery = jest.fn().mockResolvedValueOnce({ deleted: 0, total: 1 });
      esClient.updateByQuery = jest.fn();
      await expect(deleteAgentUploadFile(esClient, id)).rejects.toThrow(
        `Failed to delete file ${id} from file storage data stream`
      );
      expect(esClient.deleteByQuery).toHaveBeenCalledTimes(1);
      expect(esClient.updateByQuery).not.toHaveBeenCalled();
    });
    it('if metadata deletion failed due to ES client error', async () => {
      esClient.deleteByQuery = jest.fn().mockResolvedValueOnce({ total: 0 });
      esClient.updateByQuery = jest.fn().mockRejectedValueOnce(new Error('some es error'));
      await expect(deleteAgentUploadFile(esClient, id)).rejects.toThrow('some es error');
      expect(esClient.deleteByQuery).toHaveBeenCalledTimes(1);
      expect(esClient.updateByQuery).toHaveBeenCalledTimes(1);
    });
    it('if metadata deletion failed due to no files deleted', async () => {
      esClient.deleteByQuery = jest.fn().mockResolvedValueOnce({ total: 0 });
      esClient.updateByQuery = jest.fn().mockResolvedValueOnce({ total: 0 });
      await expect(deleteAgentUploadFile(esClient, id)).rejects.toThrow(
        `Failed to update file ${id} metadata`
      );
      expect(esClient.deleteByQuery).toHaveBeenCalledTimes(1);
      expect(esClient.updateByQuery).toHaveBeenCalledTimes(1);
    });
  });
});
