/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { coreMock } from '@kbn/core/server/mocks';
import type { KibanaRequest } from '@kbn/core/server';

/** The engine's `coreStart`, which is `coreMock.createStart()` in this harness. */
type MockedCoreStart = ReturnType<typeof coreMock.createStart>;

/**
 * `callKibanaApi` (behind every `kibana.request` step) reads the authorization
 * header off the workflow's fake request and throws when it is absent. The
 * `WorkflowRunFixture` request is `{} as KibanaRequest`, so any `kibana.request`
 * step (the review's journal notes, and its read-back of the proposal decision)
 * fails outright unless the fixture's request carries one.
 */
export const withFakeAuthorizationHeader = (request: KibanaRequest): KibanaRequest =>
  ({
    ...request,
    headers: {
      ...(request as { headers?: Record<string, unknown> }).headers,
      authorization: 'Bearer fake-token',
    },
  }) as KibanaRequest;

import type {
  HttpSelfFetchOptions,
  HttpSelfResponse,
  HttpSelfScopedClient,
} from '@kbn/core-http-server';

/**
 * Mocks `coreStart.http.selfClient.asScoped(request).fetch`, which is what
 * `callKibanaApi` calls to reach a `kibana.request` step's target — real HTTP
 * is not available in this harness.
 *
 * Routes exactly the three paths the AlertZero worker chain's `kibana.request`
 * steps ever hit:
 *  - `GET /api/attack_discovery/_find?ids=…` — the review's `resolve_display_text`
 *    step, which reads the discovery's analyst-facing title and summary. Answered
 *    from the same seeded Attack Discovery document the FP/TP analysis loads. An
 *    unseeded id yields an empty `data` list, which the review treats as "fall
 *    back to the persisted inputs".
 *  - `POST /s/:space/api/chat/converse` — the journal-note helper
 *    (`system-alertzero-journal-note`), which posts a `trigger_mode: never`
 *    user_message. Faked as a no-op 200: the chain's plumbing does not depend
 *    on the journal's own persistence, only on the note-append call not
 *    failing the caller (every call site sets `on-failure: continue` anyway).
 *  - `GET /internal/proposals/:id` — `read_proposal_decision` in the review,
 *    reading back `dismissReason`/`decidedBy`/`rationale`, which the escalation
 *    gate's own `workflow.output` does not carry. Answered from the SAME
 *    `ProposalsService` instance the gate's real step definitions write
 *    through, so the two paths cannot disagree about a proposal's state.
 *
 * `kibana.SetAlertsStatus` (the review's `acknowledge_correlated_alerts`
 * connector step) goes through the same client with a generated path; any `200`
 * object satisfies its `z.record` response schema. The parsed update feeds the
 * fixture's `verify_alerts_retired` read-back.
 */
export const installKibanaRequestFake = ({
  coreStart,
  fakeRequest,
  getProposal,
  findAttackDiscoveries,
  onSetAlertsStatus,
}: {
  coreStart: MockedCoreStart;
  fakeRequest: KibanaRequest;
  getProposal: (id: string, spaceId: string) => Promise<unknown>;
  findAttackDiscoveries: (ids: string[]) => Array<Record<string, unknown>>;
  /** Receives each `kibana.SetAlertsStatus` update parsed out of the request body. */
  onSetAlertsStatus?: (update: { status: string; alertIds: string[] }) => void;
}): jest.Mock => {
  // `callKibanaApi` builds the path with `basePath.prepend`; a fake request
  // carries no base path, so the path is used unchanged.
  jest.mocked(coreStart.http.basePath.prepend).mockImplementation((path: string) => path);
  const urlFor = (path: string) => `http://localhost:5601${path}`;

  const fetchMock = jest.fn(
    async (path: string, options: HttpSelfFetchOptions = {}): Promise<HttpSelfResponse> => {
      const method = options.method ?? 'GET';

      const converseMatch = path.match(/\/s\/([^/]+)\/api\/chat\/converse$/);
      if (converseMatch && method === 'POST') {
        return selfClientResponse(urlFor(path), 200, {
          conversation_id: 'journal',
          status: 'accepted',
        });
      }

      if (method === 'POST' && /\/api\/detection_engine\/signals\/status/.test(path)) {
        const body = options.body as Record<string, unknown> | undefined;
        const filter = (body as { query?: { bool?: { filter?: unknown[] } } })?.query?.bool?.filter;
        const idsClause = Array.isArray(filter)
          ? filter.find((clause) => (clause as { ids?: unknown })?.ids)
          : undefined;
        const alertIds =
          ((idsClause as { ids?: { values?: string[] } })?.ids?.values as string[] | undefined) ??
          [];
        onSetAlertsStatus?.({
          status: String((body as { status?: unknown })?.status ?? ''),
          alertIds,
        });
        return selfClientResponse(urlFor(path), 200, { updated: alertIds.length });
      }

      if (method === 'GET' && /\/api\/attack_discovery\/_find$/.test(path)) {
        const idsParam = options.query?.ids;
        const ids = typeof idsParam === 'string' ? idsParam.split(',').filter(Boolean) : [];
        return selfClientResponse(urlFor(path), 200, { data: findAttackDiscoveries(ids) });
      }

      const proposalMatch = path.match(/\/internal\/proposals\/([^/?]+)/);
      if (proposalMatch && method === 'GET') {
        const spaceMatch = path.match(/\/s\/([^/]+)\//);
        const spaceId = spaceMatch ? spaceMatch[1] : 'fake_space_id';
        try {
          const proposal = await getProposal(decodeURIComponent(proposalMatch[1]), spaceId);
          return selfClientResponse(urlFor(path), 200, proposal);
        } catch (error) {
          return selfClientResponse(urlFor(path), 404, {
            message: error instanceof Error ? error.message : String(error),
          });
        }
      }

      throw new Error(`installKibanaRequestFake: unhandled self client fetch ${method} ${path}`);
    }
  );

  const scopedClient: HttpSelfScopedClient = {
    // `callKibanaApi` always asks for the full response (`asResponse: true`).
    fetch: ((_path: string, _options?: HttpSelfFetchOptions & { asResponse?: boolean }) =>
      fetchMock(_path, _options)) as HttpSelfScopedClient['fetch'],
  };
  jest.mocked(coreStart.http.selfClient.asScoped).mockImplementation((request: KibanaRequest) => {
    if (request !== fakeRequest) {
      throw new Error('installKibanaRequestFake: self client scoped to an unexpected request');
    }
    return scopedClient;
  });
  return fetchMock;
};

/**
 * The `{ request, response }` pair `callKibanaApi` destructures off the self
 * client. The response is shaped by hand because this Jest environment's global
 * `Response` carries no body, which `parseResponseBody` would read as `null`.
 */
const selfClientResponse = (url: string, status: number, body: unknown): HttpSelfResponse => {
  const text = JSON.stringify(body);
  const bytes = new TextEncoder().encode(text);
  const response = {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    body: {
      getReader: () => {
        let done = false;
        return {
          read: async () => {
            if (done) {
              return { done: true, value: undefined };
            }
            done = true;
            return { done: false, value: bytes };
          },
          releaseLock: () => {},
          cancel: async () => {},
        };
      },
    },
  };
  return {
    fetchOptions: { path: url },
    request: { url } as Request,
    response: response as unknown as Response,
  };
};
