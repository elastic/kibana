/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from "@elastic/elasticsearch";
import type { DiagnosticResult } from "@elastic/elasticsearch";
import type { ElasticsearchClient } from "@kbn/core/server";
import type { AiIndexDest } from "../../common/http_api/ai_indices";
import {
  appendKiRevision,
  bulkPutKiRevisions,
  putKiRevision,
  rewrittenKiTimestamp,
  writeKiRevision,
  type KiRevision,
  type StoredKi,
} from "./ki_revision";
import { KiConflictError, KiNotFoundError } from "./errors";
import { mockKiWriter } from "../step_types/test_utils";

const createResponseError = (name: string, statusCode: number) =>
  new errors.ResponseError({
    meta: {
      aborted: false,
      attempts: 1,
      connection: null,
      context: null,
      name,
      request: {} as unknown as DiagnosticResult["meta"]["request"],
    },
    warnings: [],
    body: name,
    statusCode,
  });

const dataStreamDest: AiIndexDest = {
  type: "data_stream",
  value: "ai-index-ds-my-ai-index",
};
const indexDest: AiIndexDest = {
  type: "index",
  value: "ai-index-idx-my-ai-index",
};
const aiIndexId = "my-ai-index";
const kiId = "ki-1";
const backingIndex = ".ds-ai-index-ds-my-ai-index-000001";
const pinnedBackingIndex = "ai-index-idx-my-ai-index-000001";

const storedKi: StoredKi = {
  type: "index_metadata",
  title: "logs-* index profile",
  id: kiId,
};

const changes = {
  updated_at: "2026-03-20T12:00:00.000Z",
  governance: { provenance: { updated_by: mockKiWriter } },
};

describe("appendKiRevision", () => {
  it("indexes with wait_for refresh when refresh is true", async () => {
    const esClient = {
      index: jest.fn().mockResolvedValue({ _id: "written-rev" }),
    } as unknown as ElasticsearchClient;

    await appendKiRevision({
      esClient,
      destValue: dataStreamDest.value,
      kiId,
      source: storedKi,
      changes,
      refresh: true,
    });

    expect(esClient.index).toHaveBeenCalledWith(
      expect.objectContaining({
        index: dataStreamDest.value,
        op_type: "create",
        refresh: "wait_for",
        document: expect.objectContaining({
          id: kiId,
          "@timestamp": changes.updated_at,
        }),
      }),
      { signal: undefined }
    );
  });

  it("omits refresh when refresh is false", async () => {
    const esClient = {
      index: jest.fn().mockResolvedValue({ _id: "written-rev" }),
    } as unknown as ElasticsearchClient;

    await appendKiRevision({
      esClient,
      destValue: dataStreamDest.value,
      kiId,
      source: storedKi,
      changes,
      refresh: false,
    });

    expect(esClient.index).toHaveBeenCalledWith(
      expect.not.objectContaining({ refresh: "wait_for" }),
      { signal: undefined }
    );
  });
});

describe("writeKiRevision data_stream", () => {
  const revision: KiRevision = {
    index: backingIndex,
    documentId: kiId,
    source: storedKi,
  };

  it("returns updated and appends without calling update", async () => {
    const esClient = {
      index: jest.fn().mockResolvedValue({ _id: "written-rev" }),
      update: jest.fn(),
    } as unknown as ElasticsearchClient;

    const result = await writeKiRevision({
      esClient,
      aiIndexId,
      dest: dataStreamDest,
      kiId,
      revision,
      changes,
    });

    expect(result).toEqual({ result: "updated" });
    expect(esClient.update).not.toHaveBeenCalled();
    expect(esClient.index).toHaveBeenCalled();
  });
});

describe("putKiRevision", () => {
  const document: StoredKi = { ...storedKi, updated_at: changes.updated_at };

  it("indexes a fresh document on an index dest without op_type when failIfExists is false", async () => {
    const esClient = {
      index: jest.fn().mockResolvedValue({}),
    } as unknown as ElasticsearchClient;

    await putKiRevision({
      esClient,
      aiIndexId,
      dest: indexDest,
      kiId,
      document,
    });

    expect(esClient.index).toHaveBeenCalledWith(
      {
        index: indexDest.value,
        id: kiId,
        document,
      },
      { signal: undefined }
    );
  });

  it("indexes a fresh document on an index dest with op_type create when failIfExists is true", async () => {
    const esClient = {
      index: jest.fn().mockResolvedValue({}),
    } as unknown as ElasticsearchClient;

    await putKiRevision({
      esClient,
      aiIndexId,
      dest: indexDest,
      kiId,
      document,
      failIfExists: true,
    });

    expect(esClient.index).toHaveBeenCalledWith(
      {
        index: indexDest.value,
        id: kiId,
        document,
        op_type: "create",
      },
      { signal: undefined }
    );
  });

  it("overwrites an existing revision on an index dest with optimistic concurrency", async () => {
    const esClient = {
      index: jest.fn().mockResolvedValue({}),
    } as unknown as ElasticsearchClient;
    const existing = {
      index: pinnedBackingIndex,
      documentId: "doc-1",
      seqNo: 5,
      primaryTerm: 2,
    };

    await putKiRevision({
      esClient,
      aiIndexId,
      dest: indexDest,
      kiId,
      document,
      existing,
    });

    expect(esClient.index).toHaveBeenCalledWith(
      {
        index: pinnedBackingIndex,
        id: "doc-1",
        document,
        if_seq_no: 5,
        if_primary_term: 2,
      },
      { signal: undefined }
    );
  });

  it("always creates on a data stream dest without an id", async () => {
    const esClient = {
      index: jest.fn().mockResolvedValue({}),
    } as unknown as ElasticsearchClient;
    const existing = {
      index: backingIndex,
      documentId: kiId,
      seqNo: 1,
      primaryTerm: 1,
    };

    await putKiRevision({
      esClient,
      aiIndexId,
      dest: dataStreamDest,
      kiId,
      document,
      existing,
      failIfExists: false,
    });

    const indexCall = (esClient.index as jest.Mock).mock.calls[0][0];
    expect(indexCall).toEqual({
      index: backingIndex,
      document,
      op_type: "create",
    });
    expect(indexCall).not.toHaveProperty("id");
  });

  it("throws KiNotFoundError when index returns 404", async () => {
    const esClient = {
      index: jest
        .fn()
        .mockRejectedValue(
          createResponseError("index_not_found_exception", 404)
        ),
    } as unknown as ElasticsearchClient;

    await expect(
      putKiRevision({
        esClient,
        aiIndexId,
        dest: indexDest,
        kiId,
        document,
      })
    ).rejects.toThrow(new KiNotFoundError(aiIndexId, kiId));
  });

  it("throws KiConflictError when index returns 409", async () => {
    const esClient = {
      index: jest
        .fn()
        .mockRejectedValue(
          createResponseError("version_conflict_engine_exception", 409)
        ),
    } as unknown as ElasticsearchClient;

    await expect(
      putKiRevision({
        esClient,
        aiIndexId,
        dest: indexDest,
        kiId,
        document,
        failIfExists: true,
      })
    ).rejects.toThrow(new KiConflictError(aiIndexId, kiId));
  });
});

describe("bulkPutKiRevisions", () => {
  const bulk = jest.fn();
  const esClient = { bulk } as unknown as ElasticsearchClient;
  const document = { id: "ki-1", title: "A" };
  const existing = {
    index: "ai-index-idx-my-ai-index",
    documentId: "ki-1",
    seqNo: 7,
    primaryTerm: 2,
  };

  beforeEach(() => bulk.mockReset());

  it("guards an overwrite with the revision it read, creates the rest, and waits for one refresh", async () => {
    bulk.mockResolvedValue({
      errors: false,
      items: [{ index: { status: 200 } }, { create: { status: 201 } }],
    });

    const results = await bulkPutKiRevisions({
      esClient,
      dest: indexDest,
      writes: [
        { kiId: "ki-1", document, existing },
        { kiId: "ki-2", document: { id: "ki-2" } },
      ],
    });

    expect(bulk).toHaveBeenCalledTimes(1);
    expect(bulk).toHaveBeenCalledWith(
      {
        refresh: "wait_for",
        operations: [
          {
            index: {
              _index: existing.index,
              _id: "ki-1",
              if_seq_no: 7,
              if_primary_term: 2,
            },
          },
          document,
          { create: { _index: indexDest.value, _id: "ki-2" } },
          { id: "ki-2" },
        ],
      },
      { signal: undefined }
    );
    expect(results).toEqual([
      { kiId: "ki-1", status: "written" },
      { kiId: "ki-2", status: "written" },
    ]);
  });

  it("appends to a data stream", async () => {
    bulk.mockResolvedValue({
      errors: false,
      items: [{ create: { status: 201 } }],
    });

    await bulkPutKiRevisions({
      esClient,
      dest: dataStreamDest,
      writes: [{ kiId: "ki-1", document, existing }],
    });

    expect(bulk.mock.calls[0][0].operations).toEqual([
      { create: { _index: dataStreamDest.value } },
      document,
    ]);
  });

  it("reports each item as written, conflicted or failed", async () => {
    bulk.mockResolvedValue({
      errors: true,
      items: [
        { index: { status: 200 } },
        {
          index: {
            status: 409,
            error: { type: "version_conflict_engine_exception", reason: "x" },
          },
        },
        {
          index: {
            status: 400,
            error: { type: "mapper_parsing_exception", reason: "bad" },
          },
        },
      ],
    });

    const results = await bulkPutKiRevisions({
      esClient,
      dest: indexDest,
      writes: ["a", "b", "c"].map((id) => ({ kiId: id, document })),
    });

    expect(results).toEqual([
      { kiId: "a", status: "written" },
      { kiId: "b", status: "conflict" },
      { kiId: "c", status: "failed", error: "mapper_parsing_exception: bad" },
    ]);
  });

  it("sends nothing when there is nothing to write", async () => {
    expect(
      await bulkPutKiRevisions({ esClient, dest: indexDest, writes: [] })
    ).toEqual([]);
    expect(bulk).not.toHaveBeenCalled();
  });
});

describe("rewrittenKiTimestamp", () => {
  const now = "2026-11-23T10:00:00.000Z";
  const firstTimestamp = "2026-10-01T08:00:00.000Z";

  it("keeps the first @timestamp on an index dest", () => {
    expect(
      rewrittenKiTimestamp(indexDest, { "@timestamp": firstTimestamp }, now)
    ).toBe(firstTimestamp);
  });

  it("uses now on a data stream, where each revision needs its own time", () => {
    expect(
      rewrittenKiTimestamp(
        dataStreamDest,
        { "@timestamp": firstTimestamp },
        now
      )
    ).toBe(now);
  });

  it("uses now for a new KI or one without a @timestamp", () => {
    expect(rewrittenKiTimestamp(indexDest, undefined, now)).toBe(now);
    expect(
      rewrittenKiTimestamp(indexDest, { title: "no timestamp" }, now)
    ).toBe(now);
  });
});
