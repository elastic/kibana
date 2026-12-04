/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest, tags } from '@kbn/scout';
import type { ApiClientFixture, CookieHeader } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import { COMMON_HEADERS } from '../../../scout/api/fixtures/constants';
import type { UiamApiKey } from '../lib/uiam_keys';
import {
  getUiamKeyProfileId,
  grantInternalUiamKey,
  internalUiamKeyHeaders,
  revokeUiamKey,
} from '../lib/uiam_keys';

// Registered by the security `test_endpoints` plugin (`server/background_profile.ts`): a rule type
// that fires on every run, and a connector that records the profile ID Actions resolves for it.
const PROFILE_RULE_TYPE = 'test.securityTestEndpoints.profile';
const PROFILE_CONNECTOR_TYPE = 'test.security-profile-recorder';
const PROFILE_FEATURE_ID = 'securityTestEndpointsProfile';

/** What the recorder connector saved for one action key. */
interface RecordedActionProfile {
  recorded: boolean;
  profileId: string | null;
}

const RULE_RUN_TIMEOUT_MS = 90_000;
const TEST_TIMEOUT_MS = 180_000;

// These tests cannot be run on MKI because they rely on the Mock IdP UIAM setup.
apiTest.describe(
  '[NON-MKI] Profile ID of rule actions',
  { tag: tags.serverless.observability.complete },
  () => {
    let cookieHeader: CookieHeader;
    let sessionProfileId: string;
    let sourceKey: UiamApiKey;
    let sourceKeyProfileId: string;
    let recorderConnectorId: string;
    const ruleIds: string[] = [];

    /** Creates a rule whose action records under a new key, and returns that key. */
    const createRuleWithRecorderAction = async (
      apiClient: ApiClientFixture,
      headers: Record<string, string>
    ): Promise<string> => {
      const key = `rule-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
      const rule = await apiClient.post<{ id: string }>('api/alerting/rule', {
        headers: { ...COMMON_HEADERS, ...headers },
        responseType: 'json',
        body: {
          name: 'scout-profile-rule',
          rule_type_id: PROFILE_RULE_TYPE,
          consumer: PROFILE_FEATURE_ID,
          schedule: { interval: '1m' },
          params: {},
          actions: [
            {
              group: 'default',
              id: recorderConnectorId,
              params: { key },
              frequency: { summary: false, notify_when: 'onActiveAlert', throttle: null },
            },
          ],
        },
      });
      expect(rule).toHaveStatusCode(200);
      ruleIds.push(rule.body.id);
      return key;
    };

    /** Waits for the action that records under the key, and returns the profile ID it received. */
    const waitForRecordedProfileId = async (
      apiClient: ApiClientFixture,
      key: string
    ): Promise<string | null> => {
      let recorded: RecordedActionProfile = { recorded: false, profileId: null };
      await expect
        .poll(
          async () => {
            const response = await apiClient.get<RecordedActionProfile>(
              `internal/test_endpoints/profile/actions/${key}`,
              { headers: { ...COMMON_HEADERS, ...cookieHeader }, responseType: 'json' }
            );
            recorded = response.body;
            return recorded.recorded;
          },
          { timeout: RULE_RUN_TIMEOUT_MS, message: 'the rule action did not run' }
        )
        .toBe(true);
      return recorded.profileId;
    };

    apiTest.beforeAll(async ({ apiClient, samlAuth }) => {
      ({ cookieHeader } = await samlAuth.asInteractiveUser('admin'));
      const me = await apiClient.get<{ profile_uid: string }>('internal/security/me', {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
      expect(me).toHaveStatusCode(200);
      sessionProfileId = me.body.profile_uid;
      expect(typeof sessionProfileId).toBe('string');

      sourceKey = await grantInternalUiamKey({
        apiClient,
        cookieHeader,
        name: 'scout-rule-action-profile-source-key',
      });
      sourceKeyProfileId = await getUiamKeyProfileId(apiClient, sourceKey.apiKey);

      // One recorder for every test: each rule's action records under its own key.
      const connector = await apiClient.post<{ id: string }>('api/actions/connector', {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
        body: {
          name: 'scout-profile-recorder',
          connector_type_id: PROFILE_CONNECTOR_TYPE,
          config: {},
          secrets: {},
        },
      });
      expect(connector).toHaveStatusCode(200);
      recorderConnectorId = connector.body.id;
    });

    // Every test waits for a rule run and its action, which does not fit in the default 60s budget
    // on a loaded stack.
    apiTest.beforeEach(() => {
      apiTest.setTimeout(TEST_TIMEOUT_MS);
    });

    apiTest.afterAll(async ({ apiClient }) => {
      await Promise.allSettled([
        ...ruleIds.map((ruleId) =>
          apiClient.delete(`api/alerting/rule/${ruleId}`, {
            headers: { ...COMMON_HEADERS, ...cookieHeader },
          })
        ),
        apiClient.delete(`api/actions/connector/${recorderConnectorId}`, {
          headers: { ...COMMON_HEADERS, ...cookieHeader },
        }),
      ]);
      if (sourceKey) {
        await revokeUiamKey(apiClient, sourceKey);
      }
    });

    apiTest(
      'the action of a rule created from a session resolves the session profile ID',
      async ({ apiClient }) => {
        const key = await createRuleWithRecorderAction(apiClient, cookieHeader);

        expect(await waitForRecordedProfileId(apiClient, key)).toBe(sessionProfileId);
      }
    );

    apiTest(
      'the action of a rule created with a copy of an internal key resolves the key creator profile ID',
      async ({ apiClient }) => {
        const key = await createRuleWithRecorderAction(apiClient, {
          ...internalUiamKeyHeaders(sourceKey.apiKey),
          'x-kbn-alerting-clone-api-key': 'true',
        });

        expect(await waitForRecordedProfileId(apiClient, key)).toBe(sourceKeyProfileId);
      }
    );
  }
);
