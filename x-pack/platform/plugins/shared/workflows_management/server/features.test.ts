/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { WORKFLOW_KI_TYPE } from '@kbn/agent-builder-elastic-ai-index-ki-types';

import { WorkflowsManagementApiActions, WorkflowsManagementUiActions } from '@kbn/workflows';
import type { GatedFeature } from './features';
import { getWorkflowsManagementFeatureConfig, WorkflowsManagementFeatureConfig } from './features';
import { WORKFLOW_FORM_SAVED_OBJECT_TYPE } from './forms/form_saved_object';

const getSubFeaturePrivilege = (id: string) =>
  WorkflowsManagementFeatureConfig.subFeatures!.flatMap((subFeature) =>
    subFeature.privilegeGroups.flatMap((group) => group.privileges)
  ).find((privilege) => privilege?.id === id);

const getPrivileges = (enabledFeatures: Record<GatedFeature, boolean>) =>
  getWorkflowsManagementFeatureConfig(enabledFeatures).subFeatures!.flatMap((subFeature) =>
    subFeature.privilegeGroups.flatMap((group) => group.privileges)
  );

describe('WorkflowsManagementFeatureConfig', () => {
  it('grants ai_index read on workflow via the workflow_read sub-feature privilege', () => {
    const subPrivilege = getSubFeaturePrivilege('workflow_read')!;

    expect(subPrivilege.aiIndex).toEqual({ read: [WORKFLOW_KI_TYPE] });
    expect(subPrivilege.includeIn).toBe('read');
  });

  it('does not grant ai_index read on the top-level privileges directly', () => {
    // All workflow-specific actions are managed by sub-feature privileges; the grant reaches the
    // primary `read`/`all` privileges through the sub-feature merging in feature_privilege_iterator.
    expect(WorkflowsManagementFeatureConfig.privileges!.all.aiIndex).toBeUndefined();
    expect(WorkflowsManagementFeatureConfig.privileges!.read.aiIndex).toBeUndefined();
  });

  it('does not grant ai_index read via the managed-workflows privilege', () => {
    // The workflow KI type gates every entry on `api:read`, so widening to `readManaged` would let a
    // user who only has managed-workflow access see unmanaged workflows in the catalogue.
    const subPrivilege = getSubFeaturePrivilege('workflow_read_managed')!;

    expect(subPrivilege.aiIndex).toBeUndefined();
  });

  describe('workflow forms', () => {
    it('has no form privilege while forms are off', () => {
      expect(getWorkflowsManagementFeatureConfig({ forms: false, secrets: false })).toBe(
        WorkflowsManagementFeatureConfig
      );
      expect(getPrivileges({ forms: false, secrets: true }).map(({ id }) => id)).not.toContain(
        'workflow_form_manage'
      );
    });

    it('lets form managers write forms without workflow update', () => {
      const formPrivilege = getPrivileges({ forms: true, secrets: false }).find(
        ({ id }) => id === 'workflow_form_manage'
      )!;

      expect(formPrivilege.api).toEqual([WorkflowsManagementApiActions.manageForms]);
      expect(formPrivilege.savedObject).toEqual({
        all: [WORKFLOW_FORM_SAVED_OBJECT_TYPE],
        read: [],
      });
      expect(formPrivilege.includeIn).toBe('all');
    });

    it('gives no other privilege access to forms', () => {
      getPrivileges({ forms: true, secrets: true })
        .filter(({ id }) => id !== 'workflow_form_manage')
        .forEach(({ savedObject }) => {
          expect([...savedObject.all, ...savedObject.read]).not.toContain(
            WORKFLOW_FORM_SAVED_OBJECT_TYPE
          );
        });
    });
  });

  describe('workflow secrets', () => {
    it('has no secret privilege while the secrets plugin is disabled', () => {
      expect(getPrivileges({ forms: true, secrets: false }).map(({ id }) => id)).not.toContain(
        'workflow_secret_manage'
      );
    });

    it('lets users with All, and not Read, manage secrets', () => {
      const secretPrivilege = getPrivileges({ forms: false, secrets: true }).find(
        ({ id }) => id === 'workflow_secret_manage'
      )!;

      expect(secretPrivilege.api).toEqual([WorkflowsManagementApiActions.manageSecrets]);
      expect(secretPrivilege.ui).toEqual([WorkflowsManagementUiActions.manageSecrets]);
      expect(secretPrivilege.includeIn).toBe('all');
    });
  });
});
