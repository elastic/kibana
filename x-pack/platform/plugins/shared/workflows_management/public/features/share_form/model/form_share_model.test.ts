/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  FORM_FIX_PRIVILEGE_TEXT,
  FORM_PUBLISH_PRIVILEGE_TEXT,
  FORM_PUBLISH_SECURITY_OFF_TEXT,
  getFormFixPrivilegeText,
  getFormPublishBlockText,
} from './form_share_model';
import type { WorkflowFormOfflineReason } from '../../../../common/forms';

const NO_PRIVILEGE = { canPublish: false, cannotPublishReason: 'missing_privilege' } as const;
const NO_SECURITY = { canPublish: false, cannotPublishReason: 'security_disabled' } as const;

describe('getFormPublishBlockText', () => {
  it('has no text for a user who may publish', () => {
    expect(getFormPublishBlockText({ canPublish: true })).toBeUndefined();
  });

  it('names a security administrator for a user without the privilege', () => {
    expect(getFormPublishBlockText(NO_PRIVILEGE)).toBe(FORM_PUBLISH_PRIVILEGE_TEXT);
    // A server that sends no reason refused the user for the privilege.
    expect(getFormPublishBlockText({ canPublish: false })).toBe(FORM_PUBLISH_PRIVILEGE_TEXT);
  });

  it('names Elasticsearch security when security is off', () => {
    expect(getFormPublishBlockText(NO_SECURITY)).toBe(FORM_PUBLISH_SECURITY_OFF_TEXT);
    expect(FORM_PUBLISH_SECURITY_OFF_TEXT.publish).toBe('Publishing needs Elasticsearch security.');
  });
});

describe('getFormFixPrivilegeText', () => {
  it.each<WorkflowFormOfflineReason>([
    'no_service_account',
    'not_bound',
    'service_account_missing',
    'workflow_invalid',
    'workflow_private',
    'workflow_disabled',
  ])('adds the sentence to %s, which needs a workflow save', (reason) => {
    expect(getFormFixPrivilegeText(NO_PRIVILEGE, ['no_access_level', reason])).toBe(
      FORM_FIX_PRIVILEGE_TEXT
    );
    expect(FORM_FIX_PRIVILEGE_TEXT).toBe('These changes need a security administrator.');
  });

  it.each<WorkflowFormOfflineReason>([
    'service_accounts_disabled',
    'service_account_disabled',
    'service_account_not_assumable',
    'encryption_unavailable',
    'forms_disabled',
    'form_disabled',
    'no_access_level',
  ])('adds nothing to %s, which needs no workflow save', (reason) => {
    expect(getFormFixPrivilegeText(NO_PRIVILEGE, [reason])).toBeUndefined();
  });

  it('adds nothing for a user who may publish, or when security is off', () => {
    expect(getFormFixPrivilegeText({ canPublish: true }, ['no_service_account'])).toBeUndefined();
    expect(getFormFixPrivilegeText(NO_SECURITY, ['no_service_account'])).toBeUndefined();
  });
});
