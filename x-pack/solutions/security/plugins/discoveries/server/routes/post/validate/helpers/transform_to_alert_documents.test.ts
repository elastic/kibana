/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AuthenticatedUser } from '@kbn/core/server';
import { ALERT_RISK_SCORE, ALERT_URL, ALERT_UUID } from '@kbn/rule-data-utils';
import type { PostValidateRequestBody } from '@kbn/discoveries-schemas';
import {
  generateAttackDiscoveryAlertHash,
  transformToAlertDocuments,
} from './transform_to_alert_documents';
import {
  ALERT_ATTACK_DISCOVERY_ENTITY_SUMMARY_MARKDOWN_WITH_REPLACEMENTS,
  ALERT_ATTACK_DISCOVERY_GENERATION_SOURCE,
  ALERT_ATTACK_DISCOVERY_REPLACEMENTS,
} from '@kbn/discoveries/impl/attack_discovery/alert_fields';

/**
 * An arbitrary producer identity. Not a real producer: the AD Worker passes `watch_floor_ad_worker`.
 * This only exercises the opt-in mechanism.
 */
const TEST_GENERATION_SOURCE = 'test-producer';

const TEST_INDEX = '.adhoc.alerts-security.attack.discovery.alerts-default';

describe('transformToAlertDocuments', () => {
  it('returns the risk score of only the anonymized alert matching the discovery alert_ids', () => {
    const authenticatedUser = {
      profile_uid: 'profile-1',
      username: 'user-1',
    } as unknown as AuthenticatedUser;

    const validateRequestBody: PostValidateRequestBody = {
      alerts_context_count: 1,
      anonymized_alerts: [
        { metadata: {}, page_content: '_id,a1\nkibana.alert.risk_score,10' },
        { metadata: {}, page_content: '_id,a2\nkibana.alert.risk_score,90' },
      ],
      api_config: { action_type_id: '.gen', connector_id: 'connector-1' },
      attack_discoveries: [
        {
          alert_ids: ['a1'],
          details_markdown: 'details',
          entity_summary_markdown: 'entity',
          mitre_attack_tactics: ['Execution'],
          summary_markdown: 'summary',
          timestamp: '2025-12-15T18:39:20.762Z',
          title: 'title',
        },
      ],
      connector_name: 'Connector 1',
      enable_field_rendering: true,
      generation_uuid: 'generation-1',
      with_replacements: false,
    };

    const [doc] = transformToAlertDocuments({
      authenticatedUser,
      index: TEST_INDEX,
      now: new Date('2025-12-15T18:39:20.762Z'),
      validateRequestBody,
      spaceId: 'default',
    });

    expect(doc[ALERT_RISK_SCORE]).toBe(10);
  });

  it('returns the sum of risk scores of all anonymized alerts matching the discovery alert_ids', () => {
    const authenticatedUser = {
      profile_uid: 'profile-1',
      username: 'user-1',
    } as unknown as AuthenticatedUser;

    const validateRequestBody: PostValidateRequestBody = {
      alerts_context_count: 1,
      anonymized_alerts: [
        { metadata: {}, page_content: '_id,a1\nkibana.alert.risk_score,10' },
        { metadata: {}, page_content: '_id,a2\nkibana.alert.risk_score,20' },
        { metadata: {}, page_content: '_id,a3\nkibana.alert.risk_score,90' },
      ],
      api_config: { action_type_id: '.gen', connector_id: 'connector-1' },
      attack_discoveries: [
        {
          alert_ids: ['a1', 'a2'],
          details_markdown: 'details',
          entity_summary_markdown: 'entity',
          mitre_attack_tactics: ['Execution'],
          summary_markdown: 'summary',
          timestamp: '2025-12-15T18:39:20.762Z',
          title: 'title',
        },
      ],
      connector_name: 'Connector 1',
      enable_field_rendering: true,
      generation_uuid: 'generation-1',
      with_replacements: false,
    };

    const [doc] = transformToAlertDocuments({
      authenticatedUser,
      index: TEST_INDEX,
      now: new Date('2025-12-15T18:39:20.762Z'),
      validateRequestBody,
      spaceId: 'default',
    });

    expect(doc[ALERT_RISK_SCORE]).toBe(30);
  });

  it('returns an undefined risk score when no anonymized alert matches the discovery alert_ids', () => {
    const authenticatedUser = {
      profile_uid: 'profile-1',
      username: 'user-1',
    } as unknown as AuthenticatedUser;

    const validateRequestBody: PostValidateRequestBody = {
      alerts_context_count: 1,
      anonymized_alerts: [{ metadata: {}, page_content: '_id,a2\nkibana.alert.risk_score,42' }],
      api_config: { action_type_id: '.gen', connector_id: 'connector-1' },
      attack_discoveries: [
        {
          alert_ids: ['a1'],
          details_markdown: 'details',
          entity_summary_markdown: 'entity',
          mitre_attack_tactics: ['Execution'],
          summary_markdown: 'summary',
          timestamp: '2025-12-15T18:39:20.762Z',
          title: 'title',
        },
      ],
      connector_name: 'Connector 1',
      enable_field_rendering: true,
      generation_uuid: 'generation-1',
      with_replacements: false,
    };

    const [doc] = transformToAlertDocuments({
      authenticatedUser,
      index: TEST_INDEX,
      now: new Date('2025-12-15T18:39:20.762Z'),
      validateRequestBody,
      spaceId: 'default',
    });

    expect(doc[ALERT_RISK_SCORE]).toBeUndefined();
  });

  it('returns an undefined risk score when the matching anonymized alert has no risk score value', () => {
    const authenticatedUser = {
      profile_uid: 'profile-1',
      username: 'user-1',
    } as unknown as AuthenticatedUser;

    const validateRequestBody: PostValidateRequestBody = {
      alerts_context_count: 1,
      anonymized_alerts: [{ metadata: {}, page_content: '_id,a1\nhost.name,test-host' }],
      api_config: { action_type_id: '.gen', connector_id: 'connector-1' },
      attack_discoveries: [
        {
          alert_ids: ['a1'],
          details_markdown: 'details',
          entity_summary_markdown: 'entity',
          mitre_attack_tactics: ['Execution'],
          summary_markdown: 'summary',
          timestamp: '2025-12-15T18:39:20.762Z',
          title: 'title',
        },
      ],
      connector_name: 'Connector 1',
      enable_field_rendering: true,
      generation_uuid: 'generation-1',
      with_replacements: false,
    };

    const [doc] = transformToAlertDocuments({
      authenticatedUser,
      index: TEST_INDEX,
      now: new Date('2025-12-15T18:39:20.762Z'),
      validateRequestBody,
      spaceId: 'default',
    });

    expect(doc[ALERT_RISK_SCORE]).toBeUndefined();
  });

  it('returns the replacements array when replacements are provided', () => {
    const authenticatedUser = {
      profile_uid: 'profile-1',
      username: 'user-1',
    } as unknown as AuthenticatedUser;

    const validateRequestBody: PostValidateRequestBody = {
      alerts_context_count: 1,
      anonymized_alerts: [{ metadata: {}, page_content: 'kibana.alert.risk_score,13' }],
      api_config: { action_type_id: '.gen', connector_id: 'connector-1' },
      attack_discoveries: [
        {
          alert_ids: ['a1'],
          details_markdown: 'details',
          entity_summary_markdown: 'entity',
          mitre_attack_tactics: ['Execution'],
          summary_markdown: 'summary',
          timestamp: '2025-12-15T18:39:20.762Z',
          title: 'title',
        },
      ],
      connector_name: 'Connector 1',
      enable_field_rendering: true,
      generation_uuid: 'generation-1',
      replacements: { foo: 'bar' },
      with_replacements: false,
    };

    const [doc] = transformToAlertDocuments({
      authenticatedUser,
      index: TEST_INDEX,
      now: new Date('2025-12-15T18:39:20.762Z'),
      validateRequestBody,
      spaceId: 'default',
    });

    expect(doc[ALERT_ATTACK_DISCOVERY_REPLACEMENTS]).toEqual([{ uuid: 'foo', value: 'bar' }]);
  });

  it('returns undefined replacements when replacements are an empty object', () => {
    const authenticatedUser = {
      profile_uid: 'profile-1',
      username: 'user-1',
    } as unknown as AuthenticatedUser;

    const validateRequestBody: PostValidateRequestBody = {
      alerts_context_count: 1,
      anonymized_alerts: [{ metadata: {}, page_content: 'kibana.alert.risk_score,13' }],
      api_config: { action_type_id: '.gen', connector_id: 'connector-1' },
      attack_discoveries: [
        {
          alert_ids: ['a1'],
          details_markdown: 'details',
          entity_summary_markdown: 'entity',
          mitre_attack_tactics: ['Execution'],
          summary_markdown: 'summary',
          timestamp: '2025-12-15T18:39:20.762Z',
          title: 'title',
        },
      ],
      connector_name: 'Connector 1',
      enable_field_rendering: true,
      generation_uuid: 'generation-1',
      replacements: {},
      with_replacements: false,
    };

    const [doc] = transformToAlertDocuments({
      authenticatedUser,
      index: TEST_INDEX,
      now: new Date('2025-12-15T18:39:20.762Z'),
      validateRequestBody,
      spaceId: 'default',
    });

    expect(doc[ALERT_ATTACK_DISCOVERY_REPLACEMENTS]).toBeUndefined();
  });

  it('returns undefined for entity_summary_markdown_with_replacements when entity summary is not provided', () => {
    const authenticatedUser = {
      profile_uid: 'profile-1',
      username: 'user-1',
    } as unknown as AuthenticatedUser;

    const validateRequestBody: PostValidateRequestBody = {
      alerts_context_count: 1,
      anonymized_alerts: [{ metadata: {}, page_content: 'kibana.alert.risk_score,13' }],
      api_config: { action_type_id: '.gen', connector_id: 'connector-1' },
      attack_discoveries: [
        {
          alert_ids: ['a1'],
          details_markdown: 'details',
          entity_summary_markdown: undefined,
          mitre_attack_tactics: ['Execution'],
          summary_markdown: 'summary',
          timestamp: '2025-12-15T18:39:20.762Z',
          title: 'title',
        },
      ],
      connector_name: 'Connector 1',
      enable_field_rendering: true,
      generation_uuid: 'generation-1',
      with_replacements: false,
    };

    const [doc] = transformToAlertDocuments({
      authenticatedUser,
      index: TEST_INDEX,
      now: new Date('2025-12-15T18:39:20.762Z'),
      validateRequestBody,
      spaceId: 'default',
    });

    expect(doc[ALERT_ATTACK_DISCOVERY_ENTITY_SUMMARY_MARKDOWN_WITH_REPLACEMENTS]).toBeUndefined();
  });

  it('uses profile_uid as owner id when username is missing', () => {
    const authenticatedUser = {
      profile_uid: 'profile-1',
    } as unknown as AuthenticatedUser;

    const validateRequestBody: PostValidateRequestBody = {
      alerts_context_count: 1,
      anonymized_alerts: [{ metadata: {}, page_content: 'kibana.alert.risk_score,13' }],
      api_config: { action_type_id: '.gen', connector_id: 'connector-1' },
      attack_discoveries: [
        {
          alert_ids: ['a1'],
          details_markdown: 'details',
          entity_summary_markdown: 'entity',
          mitre_attack_tactics: ['Execution'],
          summary_markdown: 'summary',
          timestamp: '2025-12-15T18:39:20.762Z',
          title: 'title',
        },
      ],
      connector_name: 'Connector 1',
      enable_field_rendering: true,
      generation_uuid: 'generation-1',
      with_replacements: false,
    };

    const [doc] = transformToAlertDocuments({
      authenticatedUser,
      index: TEST_INDEX,
      now: new Date('2025-12-15T18:39:20.762Z'),
      validateRequestBody,
      spaceId: 'default',
    });

    expect(doc[ALERT_UUID]).toBe(
      generateAttackDiscoveryAlertHash({
        alertIds: ['a1'],
        attackDiscoveryId: undefined,
        connectorId: 'connector-1',
        ownerId: 'profile-1',
        replacements: undefined,
        spaceId: 'default',
      })
    );
  });

  describe('generation source', () => {
    const authenticatedUser = {
      profile_uid: 'profile-1',
      username: 'user-1',
    } as unknown as AuthenticatedUser;

    const validateRequestBody: PostValidateRequestBody = {
      alerts_context_count: 1,
      anonymized_alerts: [{ metadata: {}, page_content: '_id,a1\nkibana.alert.risk_score,10' }],
      api_config: { action_type_id: '.gen', connector_id: 'connector-1' },
      attack_discoveries: [
        {
          alert_ids: ['a1'],
          details_markdown: 'details',
          entity_summary_markdown: 'entity',
          mitre_attack_tactics: ['Execution'],
          summary_markdown: 'summary',
          timestamp: '2025-12-15T18:39:20.762Z',
          title: 'title',
        },
      ],
      connector_name: 'Connector 1',
      enable_field_rendering: true,
      generation_uuid: 'generation-1',
      with_replacements: false,
    };

    const transform = (generationSource?: string) =>
      transformToAlertDocuments({
        authenticatedUser,
        generationSource,
        index: TEST_INDEX,
        now: new Date('2025-12-15T18:39:20.762Z'),
        validateRequestBody,
        spaceId: 'default',
      })[0];

    it(`does NOT set ${ALERT_ATTACK_DISCOVERY_GENERATION_SOURCE} when no generation source is provided`, () => {
      // the field must be absent, not undefined: `toEqual` ignores undefined
      // properties, so an absent key is what keeps existing documents unchanged
      expect(Object.keys(transform())).not.toContain(ALERT_ATTACK_DISCOVERY_GENERATION_SOURCE);
    });

    it(`sets ${ALERT_ATTACK_DISCOVERY_GENERATION_SOURCE} when a generation source is provided`, () => {
      expect(transform(TEST_GENERATION_SOURCE)[ALERT_ATTACK_DISCOVERY_GENERATION_SOURCE]).toBe(
        TEST_GENERATION_SOURCE
      );
    });

    it('contributes the generation source to the document id', () => {
      expect(transform(TEST_GENERATION_SOURCE)[ALERT_UUID]).toBe(
        generateAttackDiscoveryAlertHash({
          alertIds: ['a1'],
          attackDiscoveryId: undefined,
          connectorId: 'connector-1',
          generationSource: TEST_GENERATION_SOURCE,
          ownerId: 'user-1',
          replacements: undefined,
          spaceId: 'default',
        })
      );
    });

    it('does not collide with the document id of a producer that omits the generation source', () => {
      expect(transform(TEST_GENERATION_SOURCE)[ALERT_UUID]).not.toBe(transform()[ALERT_UUID]);
    });

    it('keeps the document id stable across runs of the same producer', () => {
      expect(transform(TEST_GENERATION_SOURCE)[ALERT_UUID]).toBe(
        transform(TEST_GENERATION_SOURCE)[ALERT_UUID]
      );
    });

    it('gives different producers different document ids', () => {
      expect(transform('producer-a')[ALERT_UUID]).not.toBe(transform('producer-b')[ALERT_UUID]);
    });
  });
});

describe(`transformToAlertDocuments ${ALERT_URL}`, () => {
  const authenticatedUser = {
    profile_uid: 'profile-1',
    username: 'user-1',
  } as unknown as AuthenticatedUser;

  const validateRequestBody: PostValidateRequestBody = {
    alerts_context_count: 1,
    anonymized_alerts: [{ metadata: {}, page_content: '_id,a1\nkibana.alert.risk_score,10' }],
    api_config: { action_type_id: '.gen', connector_id: 'connector-1' },
    attack_discoveries: [
      {
        alert_ids: ['a1'],
        details_markdown: 'details',
        entity_summary_markdown: 'entity',
        mitre_attack_tactics: ['Execution'],
        summary_markdown: 'summary',
        timestamp: '2025-12-15T18:39:20.762Z',
        title: 'title',
      },
    ],
    connector_name: 'Connector 1',
    enable_field_rendering: true,
    generation_uuid: 'generation-1',
    with_replacements: false,
  };

  const transform = (spaceId = 'default', publicBaseUrl?: string, serverBasePath?: string) =>
    transformToAlertDocuments({
      authenticatedUser,
      index: `.adhoc.alerts-security.attack.discovery.alerts-${spaceId}`,
      now: new Date('2025-12-15T18:39:20.762Z'),
      publicBaseUrl,
      serverBasePath,
      spaceId,
      validateRequestBody,
    })[0];

  const getQuery = (spaceId: string) =>
    `?index=${encodeURIComponent(
      `.adhoc.alerts-security.attack.discovery.alerts-${spaceId}`
    )}&timestamp=${encodeURIComponent('2025-12-15T18:39:20.762Z')}`;

  it('points to the attack details redirect route, which is served by the Security app', () => {
    const doc = transform();

    expect(doc[ALERT_URL]).toBe(
      `/app/security/attacks/redirect/${doc[ALERT_UUID]}${getQuery('default')}`
    );
  });

  it('does not point to a per-attack path directly under the Attacks page, which is not routed', () => {
    const doc = transform();

    expect(doc[ALERT_URL]).not.toBe(`/app/security/attacks/${doc[ALERT_UUID]}`);
  });

  it('targets the space and the index of the attack', () => {
    const url = transform('my-space')[ALERT_URL] as string;

    expect(url).toContain('/s/my-space/app/security/attacks/redirect/');
    expect(url).toContain(
      `index=${encodeURIComponent('.adhoc.alerts-security.attack.discovery.alerts-my-space')}`
    );
  });

  describe('with `serverBasePath` and without `publicBaseUrl`', () => {
    it('keeps the server base path, so the link resolves when `server.basePath` is set', () => {
      const doc = transform('default', undefined, '/kbn');

      expect(doc[ALERT_URL]).toBe(
        `/kbn/app/security/attacks/redirect/${doc[ALERT_UUID]}${getQuery('default')}`
      );
    });

    it('keeps the server base path in front of the space of a non-default space', () => {
      const doc = transform('my-space', undefined, '/kbn');

      expect(doc[ALERT_URL]).toBe(
        `/kbn/s/my-space/app/security/attacks/redirect/${doc[ALERT_UUID]}${getQuery('my-space')}`
      );
    });

    it('does not add the server base path to an absolute URL built from `publicBaseUrl`', () => {
      const doc = transform('default', 'https://example.com/kbn', '/kbn');

      expect(doc[ALERT_URL]).toBe(
        `https://example.com/kbn/app/security/attacks/redirect/${doc[ALERT_UUID]}${getQuery(
          'default'
        )}`
      );
    });
  });

  describe('with `publicBaseUrl`', () => {
    it('is an absolute URL', () => {
      const doc = transform('default', 'https://kibana.example.com');

      expect(doc[ALERT_URL]).toBe(
        `https://kibana.example.com/app/security/attacks/redirect/${doc[ALERT_UUID]}${getQuery(
          'default'
        )}`
      );
    });

    it('is an absolute URL in a non-default space', () => {
      const doc = transform('my-space', 'https://kibana.example.com');

      expect(doc[ALERT_URL]).toBe(
        `https://kibana.example.com/s/my-space/app/security/attacks/redirect/${
          doc[ALERT_UUID]
        }${getQuery('my-space')}`
      );
    });

    it('keeps the server base path of the deployment', () => {
      const doc = transform('my-space', 'https://example.com/kibana');

      expect(doc[ALERT_URL]).toBe(
        `https://example.com/kibana/s/my-space/app/security/attacks/redirect/${
          doc[ALERT_UUID]
        }${getQuery('my-space')}`
      );
    });
  });
});
