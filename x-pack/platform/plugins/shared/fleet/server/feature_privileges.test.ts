/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  LEGACY_PACKAGE_POLICY_SAVED_OBJECT_TYPE,
  PACKAGE_POLICY_SAVED_OBJECT_TYPE,
  AGENT_POLICY_SAVED_OBJECT_TYPE,
  LEGACY_AGENT_POLICY_SAVED_OBJECT_TYPE,
} from '../common/constants';

import {
  OUTPUT_SAVED_OBJECT_TYPE,
  DOWNLOAD_SOURCE_SAVED_OBJECT_TYPE,
  FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
  FLEET_PROXY_SAVED_OBJECT_TYPE,
  SPACE_SETTINGS_SAVED_OBJECT_TYPE,
  PACKAGES_SAVED_OBJECT_TYPE,
  ASSETS_SAVED_OBJECT_TYPE,
  PRECONFIGURATION_DELETION_RECORD_SAVED_OBJECT_TYPE,
  CLOUD_CONNECTOR_SAVED_OBJECT_TYPE,
} from './constants';

import {
  allSavedObjectTypes,
  agentPoliciesAllSavedObjectTypes,
  settingsAllSavedObjectTypes,
  integrationsAllSavedObjectTypes,
} from './feature_privileges';

// These lists drive the `savedObject.all` grants on Fleet's Kibana feature sub-privileges. The
// generic `/api/saved_objects/*` HTTP routes are authorized against them, so a type that leaks into
// a sub-feature's write set lets a role that only holds that sub-feature raw-write the type and
// bypass Fleet's own route authorization (security#16356). These tests pin the ownership so a future
// edit that re-widens a list fails loudly.
describe('feature privilege saved object write sets', () => {
  describe('agentPoliciesAllSavedObjectTypes', () => {
    it('owns only agent-policy and package-policy writes', () => {
      expect([...agentPoliciesAllSavedObjectTypes].sort()).toEqual(
        [
          LEGACY_AGENT_POLICY_SAVED_OBJECT_TYPE,
          AGENT_POLICY_SAVED_OBJECT_TYPE,
          LEGACY_PACKAGE_POLICY_SAVED_OBJECT_TYPE,
          PACKAGE_POLICY_SAVED_OBJECT_TYPE,
        ].sort()
      );
    });

    it('does not grant write on outputs (the security#16356 output-redirect path)', () => {
      expect(agentPoliciesAllSavedObjectTypes).not.toContain(OUTPUT_SAVED_OBJECT_TYPE);
    });
  });

  describe('settingsAllSavedObjectTypes', () => {
    it('owns only the settings-managed types', () => {
      expect([...settingsAllSavedObjectTypes].sort()).toEqual(
        [
          OUTPUT_SAVED_OBJECT_TYPE,
          DOWNLOAD_SOURCE_SAVED_OBJECT_TYPE,
          FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
          FLEET_PROXY_SAVED_OBJECT_TYPE,
          SPACE_SETTINGS_SAVED_OBJECT_TYPE,
        ].sort()
      );
    });

    it('does not grant write on agent or package policies', () => {
      expect(settingsAllSavedObjectTypes).not.toContain(AGENT_POLICY_SAVED_OBJECT_TYPE);
      expect(settingsAllSavedObjectTypes).not.toContain(PACKAGE_POLICY_SAVED_OBJECT_TYPE);
    });
  });

  describe('integrationsAllSavedObjectTypes', () => {
    it('owns package installation, package policies and cloud connectors', () => {
      expect([...integrationsAllSavedObjectTypes].sort()).toEqual(
        [
          LEGACY_PACKAGE_POLICY_SAVED_OBJECT_TYPE,
          PACKAGE_POLICY_SAVED_OBJECT_TYPE,
          PACKAGES_SAVED_OBJECT_TYPE,
          ASSETS_SAVED_OBJECT_TYPE,
          PRECONFIGURATION_DELETION_RECORD_SAVED_OBJECT_TYPE,
          CLOUD_CONNECTOR_SAVED_OBJECT_TYPE,
        ].sort()
      );
    });

    it('does not grant write on outputs or agent policies', () => {
      expect(integrationsAllSavedObjectTypes).not.toContain(OUTPUT_SAVED_OBJECT_TYPE);
      expect(integrationsAllSavedObjectTypes).not.toContain(AGENT_POLICY_SAVED_OBJECT_TYPE);
    });
  });

  describe('owned write sets vs. the broad list', () => {
    it('every per-sub-feature write set is a strict subset of allSavedObjectTypes', () => {
      for (const ownedSet of [
        agentPoliciesAllSavedObjectTypes,
        settingsAllSavedObjectTypes,
        integrationsAllSavedObjectTypes,
      ]) {
        for (const type of ownedSet) {
          expect(allSavedObjectTypes).toContain(type);
        }
        // strict subset: none of them may re-expand to the full shared list
        expect(ownedSet.length).toBeLessThan(allSavedObjectTypes.length);
      }
    });

    it('no single type is writable from every sub-feature (no shared write surface)', () => {
      const writableFromAll = allSavedObjectTypes.filter(
        (type) =>
          agentPoliciesAllSavedObjectTypes.includes(type) &&
          settingsAllSavedObjectTypes.includes(type) &&
          integrationsAllSavedObjectTypes.includes(type)
      );
      expect(writableFromAll).toEqual([]);
    });
  });
});
