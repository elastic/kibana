/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture } from '@kbn/scout';
import { apiTest, tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import { PROVISIONING_CALLBACK_TOKEN_HEADER } from '../../../../common/constants';

const INTERNAL_HEADERS = {
  'elastic-api-version': '1',
  'x-elastic-internal-origin': 'kibana',
  'kbn-xsrf': 'scout',
};
const PUBLIC_HEADERS = { 'elastic-api-version': '2023-10-31' };

const ACCOUNT_ID = '123456789012';
/** What the user types into the New Identity form while the stack is still deploying. */
const TYPED_ROLE_ARN = `arn:aws:iam::${ACCOUNT_ID}:role/ElasticFederatedIdentityTyped`;
/** What the stack's Lambda reports once CloudFormation has created the role. */
const STACK_ROLE_ARN = `arn:aws:iam::${ACCOUNT_ID}:role/ElasticWorkloadIdentityRole`;
const STACK_ARN = `arn:aws:cloudformation:us-east-1:${ACCOUNT_ID}:stack/ElasticFederatedIdentity/11111111-2222-3333-4444-555555555555`;

// Fleet rejects a duplicate connector name, so an interrupted run that left one behind must not
// fail every later run.
const RUN_SUFFIX = Date.now().toString(36);

interface CallbackItem {
  id: string;
  status: 'pending' | 'receiving' | 'received' | 'cancelled';
  role_arn?: string;
  stack_arn?: string;
  connector_name?: string;
  cloud_connector_id?: string;
}

/**
 * The CloudFormation callback and the manual path of the New Identity form share one record: Launch
 * mints it, the stack's Lambda reports to it with the record's single-use token, and a Create
 * pressed by hand retires it first (`DELETE` on the record), so a report that lands later cannot
 * create a second identity next to the typed one. The browser-side half (cancel before create,
 * picking up an identity the stack already made) is unit-tested; this exercises the server end to
 * end, as the Lambda and the browser would call it.
 */
apiTest.describe(
  'Provisioning callback when the identity was typed in before the stack reported',
  { tag: tags.stateful.classic },
  () => {
    const cloudConnectorIds: string[] = [];
    let cookieHeader: Record<string, string>;

    const internalHeaders = () => ({ ...INTERNAL_HEADERS, ...cookieHeader });

    apiTest.beforeAll(async ({ samlAuth }) => {
      ({ cookieHeader } = await samlAuth.asInteractiveUser('admin'));
    });

    apiTest.afterAll(async ({ kbnClient }) => {
      for (const id of cloudConnectorIds) {
        await kbnClient
          .request({
            method: 'DELETE',
            path: `/api/fleet/cloud_connectors/${id}?force=true`,
            headers: PUBLIC_HEADERS,
          })
          .catch(() => {});
      }
    });

    /** What Launch does: mints the record the stack will report to, with the identity's name. */
    const launch = async (
      apiClient: ApiClientFixture,
      connectorName: string,
      blueprintVersion: string
    ) => {
      const launched = await apiClient.post<{ item: CallbackItem; token: string }>(
        'internal/fleet/iac_provisioner/callbacks',
        {
          headers: internalHeaders(),
          body: {
            provider: 'aws',
            surface: 'onboarding',
            connector_name: connectorName,
            account_type: 'single-account',
            iac_key: 'a'.repeat(64),
            iac_blueprint_id: 'aws/workload_identity_federation',
            iac_blueprint_version: blueprintVersion,
          },
          responseType: 'json',
        }
      );
      expect(launched).toHaveStatusCode(200);
      expect(launched.body.item.status).toBe('pending');
      return launched.body;
    };

    /** What the stack's Lambda sends, as a stack launched before origin proofs would. */
    const report = (
      apiClient: ApiClientFixture,
      callbackId: string,
      token: string,
      values: { role_arn: string; stack_arn: string }
    ) =>
      apiClient.post<{ status?: string; message?: string }>(
        `api/fleet/iac_provisioner/callbacks/${callbackId}`,
        {
          headers: {
            ...PUBLIC_HEADERS,
            'kbn-xsrf': 'true',
            [PROVISIONING_CALLBACK_TOKEN_HEADER]: token,
          },
          body: values,
          responseType: 'json',
        }
      );

    /** What Create does first: retires the record so a late report cannot make an identity. */
    const retire = (
      apiClient: ApiClientFixture,
      callbackId: string
    ) =>
      apiClient.delete<{ item: CallbackItem }>(
        `internal/fleet/iac_provisioner/callbacks/${callbackId}`,
        { headers: internalHeaders(), responseType: 'json' }
      );

    const getRecord = (
      apiClient: ApiClientFixture,
      callbackId: string
    ) =>
      apiClient.get<{ item: CallbackItem }>(
        `internal/fleet/iac_provisioner/callbacks/${callbackId}`,
        { headers: internalHeaders(), responseType: 'json' }
      );

    const listConnectorsNamed = async (
      apiClient: ApiClientFixture,
      name: string
    ) => {
      const listed = await apiClient.get<{
        items: Array<{ id: string; name: string; vars: Record<string, { value: string }> }>;
      }>('api/fleet/cloud_connectors?perPage=1000', {
        headers: { ...PUBLIC_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
      expect(listed).toHaveStatusCode(200);
      return listed.body.items.filter((item) => item.name === name);
    };

    apiTest(
      'a report that lands after the identity was typed in is turned away and makes no second identity',
      async ({ apiClient, kbnClient }) => {
        const connectorName = `iac-callback-typed-first-${RUN_SUFFIX}`;
        // The current blueprint sends an origin proof, and this report carries none: a record the
        // browser retired is refused before the proof is even asked for, so no STS round trip is
        // needed to turn a late report away.
        const { item: record, token } = await launch(apiClient, connectorName, '1.5.2');

        // The user gave up waiting, pasted the role ARN and pressed Create. The form retires the
        // record first and only then stores the identity.
        const retired = await retire(apiClient, record.id);
        expect(retired).toHaveStatusCode(200);
        expect(retired.body.item.status).toBe('cancelled');
        expect(retired.body.item.cloud_connector_id).toBeUndefined();

        const { data: created } = await kbnClient.request<{ item: { id: string } }>({
          method: 'POST',
          path: '/api/fleet/cloud_connectors',
          headers: PUBLIC_HEADERS,
          body: {
            name: connectorName,
            cloudProvider: 'aws',
            accountType: 'single-account',
            vars: { role_arn: { type: 'text', value: TYPED_ROLE_ARN } },
          },
        });
        cloudConnectorIds.push(created.item.id);

        // CloudFormation finishes later and the Lambda reports with the token it was launched with.
        // 410 is final for the Lambda: it does not retry a 4xx, and the stack still completes.
        const late = await report(apiClient, record.id, token, {
          role_arn: STACK_ROLE_ARN,
          stack_arn: STACK_ARN,
        });
        expect(late).toHaveStatusCode(410);
        expect(late.body.message).toBe('Callback is no longer accepting values');

        // Not a conflict either: the retired record holds no values to disagree with, so a report
        // naming the very role the user typed is turned away the same.
        const withTypedRole = await report(apiClient, record.id, token, {
          role_arn: TYPED_ROLE_ARN,
          stack_arn: STACK_ARN,
        });
        expect(withTypedRole).toHaveStatusCode(410);

        // The record kept nothing of the report and names no identity.
        const after = await getRecord(apiClient, record.id);
        expect(after).toHaveStatusCode(200);
        expect(after.body.item.status).toBe('cancelled');
        expect(after.body.item.role_arn).toBeUndefined();
        expect(after.body.item.stack_arn).toBeUndefined();
        expect(after.body.item.cloud_connector_id).toBeUndefined();

        // One identity, the typed one; the stack's role was not stored anywhere.
        const connectors = await listConnectorsNamed(apiClient, connectorName);
        expect(connectors).toHaveLength(1);
        expect(connectors[0].id).toBe(created.item.id);
        expect(connectors[0].vars.role_arn.value).toBe(TYPED_ROLE_ARN);
      }
    );

    apiTest(
      'an identity the stack reported before Create was pressed is handed back instead of a second one being made',
      async ({ apiClient }) => {
        const connectorName = `iac-callback-stack-first-${RUN_SUFFIX}`;
        // A blueprint from before origin proofs, so the report is accepted without one.
        const { item: record, token } = await launch(apiClient, connectorName, '1.4.0');

        // The stack reports while the user is still typing.
        const reported = await report(apiClient, record.id, token, {
          role_arn: STACK_ROLE_ARN,
          stack_arn: STACK_ARN,
        });
        expect(reported).toHaveStatusCode(200);
        expect(reported.body.status).toBe('received');

        // Create's first step finds the record received: the form selects that identity and
        // never posts the typed one (`cancel` answers `created`).
        const retired = await retire(apiClient, record.id);
        expect(retired).toHaveStatusCode(200);
        expect(retired.body.item.status).toBe('received');
        expect(retired.body.item.cloud_connector_id).toBeDefined();
        cloudConnectorIds.push(retired.body.item.cloud_connector_id!);

        // The identity the stack made carries the name given at Launch and the stack's values.
        const connectors = await listConnectorsNamed(apiClient, connectorName);
        expect(connectors).toHaveLength(1);
        expect(connectors[0].id).toBe(retired.body.item.cloud_connector_id);
        expect(connectors[0].vars.role_arn.value).toBe(STACK_ROLE_ARN);

        // A retry of the Lambda's report after the hand-back is still answered as received.
        const replay = await report(apiClient, record.id, token, {
          role_arn: STACK_ROLE_ARN,
          stack_arn: STACK_ARN,
        });
        expect(replay).toHaveStatusCode(200);
        expect(replay.body.status).toBe('received');
      }
    );
  }
);
