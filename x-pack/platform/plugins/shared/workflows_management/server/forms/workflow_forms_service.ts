/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SPACES_EXTENSION_ID } from '@kbn/core/server';
import type { CoreStart, KibanaRequest, Logger, SavedObjectsServiceSetup } from '@kbn/core/server';
import type {
  EncryptedSavedObjectsPluginSetup,
  EncryptedSavedObjectsPluginStart,
} from '@kbn/encrypted-saved-objects-plugin/server';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';
import type { UsageCounter } from '@kbn/usage-collection-plugin/server';
import { WorkflowsManagementOperationPrivileges } from '@kbn/workflows';
import { registerWorkflowFormType, WORKFLOW_FORM_SAVED_OBJECT_TYPE } from './form_saved_object';
import type { AssertWorkflowAccess, WorkflowFormAuditLog, WorkflowFormOperation } from './types';
import type { WorkflowFormsClient, WorkflowFormsClientDeps } from './workflow_forms_client';
import { WorkflowFormsClientImpl } from './workflow_forms_client';
import type { WorkflowFormsSystemClient } from './workflow_forms_system_client';
import { WorkflowFormsSystemClientImpl } from './workflow_forms_system_client';
import { WorkflowFormsUnavailableError } from './workflow_forms_unavailable_error';
import { ensureWorkflowServiceAccountMutationAuthorized } from '../services/workflow_service_account_binding';

const includedHiddenTypes = [WORKFLOW_FORM_SAVED_OBJECT_TYPE];

const FORM_OPERATIONS: readonly WorkflowFormOperation[] = ['readForm', 'manageForm'];

export interface WorkflowFormsServiceSetupDeps {
  savedObjects: SavedObjectsServiceSetup;
  encryptedSavedObjects: EncryptedSavedObjectsPluginSetup;
  usageCounter?: UsageCounter;
}

export interface WorkflowFormsServiceStartDeps {
  core: CoreStart;
  encryptedSavedObjects: EncryptedSavedObjectsPluginStart;
  /** Undefined when security is off. Every privilege check then passes, like on routes. */
  authz: SecurityPluginStart['authz'] | undefined;
  getSpaceId: (request: KibanaRequest) => string;
  assertWorkflowAccess: AssertWorkflowAccess;
  audit: WorkflowFormAuditLog;
  logger: Logger;
  /** Lists every reason a form does not serve. The publish counters read it. */
  getFormStatus: WorkflowFormsClientDeps['getFormStatus'];
}

export interface WorkflowFormsServiceStart {
  /** Form operations for one request. Resolves the space and the caller's privileges once. */
  getClient(params: { request: KibanaRequest }): Promise<WorkflowFormsClient>;
  /** Lifecycle and public-link checks, without a user. For workflows internals only. */
  getSystemClient(): WorkflowFormsSystemClient;
  /** Whether Kibana has an encryption key, which a form needs to serve. */
  canEncrypt: boolean;
}

/** Owns the `workflow-form` saved objects. Exists only with `workflowsManagement.forms.enabled`. */
export class WorkflowFormsService {
  private canEncrypt = false;
  private usageCounter?: UsageCounter;

  setup({
    savedObjects,
    encryptedSavedObjects,
    usageCounter,
  }: WorkflowFormsServiceSetupDeps): void {
    this.canEncrypt = encryptedSavedObjects.canEncrypt;
    this.usageCounter = usageCounter;
    registerWorkflowFormType({ savedObjects, encryptedSavedObjects });
  }

  start(deps: WorkflowFormsServiceStartDeps): WorkflowFormsServiceStart {
    const {
      core,
      encryptedSavedObjects,
      authz,
      getSpaceId,
      assertWorkflowAccess,
      audit,
      logger,
      getFormStatus,
    } = deps;
    // Every call passes its namespace. The spaces extension would check the space against a
    // fake request without credentials, and Elasticsearch rejects that `_has_privileges` call.
    const internalClient = core.savedObjects.getUnsafeInternalClient({
      includedHiddenTypes,
      excludedExtensions: [SPACES_EXTENSION_ID],
    });
    const encryptedClient = encryptedSavedObjects.getClient({ includedHiddenTypes });
    const systemClient = new WorkflowFormsSystemClientImpl({
      logger,
      canEncrypt: this.canEncrypt,
      savedObjectsClient: internalClient,
      audit,
    });

    const resolvePrivileges = async (
      request: KibanaRequest,
      spaceId: string
    ): Promise<Record<WorkflowFormOperation, boolean>> => {
      if (!authz?.mode.useRbacForRequest(request)) {
        return { readForm: true, manageForm: true };
      }
      const toAction = (privilege: string) => authz.actions.api.get(privilege);
      const requested = [
        ...new Set(
          FORM_OPERATIONS.flatMap((operation) =>
            WorkflowsManagementOperationPrivileges[operation].map(toAction)
          )
        ),
      ];
      const { privileges } = await authz
        .checkPrivilegesWithRequest(request)
        .atSpace(spaceId, { kibana: requested });
      const authorized = new Set(
        privileges.kibana.filter((entry) => entry.authorized).map((entry) => entry.privilege)
      );
      const allows = (operation: WorkflowFormOperation) =>
        WorkflowsManagementOperationPrivileges[operation].every((privilege) =>
          authorized.has(toAction(privilege))
        );
      return { readForm: allows('readForm'), manageForm: allows('manageForm') };
    };

    return {
      getClient: async ({ request }) => {
        const spaceId = getSpaceId(request);
        return new WorkflowFormsClientImpl({
          request,
          spaceId,
          privileges: await resolvePrivileges(request, spaceId),
          canEncrypt: this.canEncrypt,
          internalClient,
          scopedClient: core.savedObjects.getScopedClient(request, { includedHiddenTypes }),
          encryptedClient,
          assertWorkflowAccess,
          // Publishing has the same gate as binding the service account that runs the form.
          assertCanPublish: async () => {
            if (!authz?.mode.useRbacForRequest(request)) {
              throw new WorkflowFormsUnavailableError(
                'Publishing a workflow form needs security: the form runs as a service account.'
              );
            }
            await ensureWorkflowServiceAccountMutationAuthorized(core, request);
          },
          audit,
          usageCounter: this.usageCounter,
          getFormStatus,
        });
      },
      getSystemClient: () => systemClient,
      canEncrypt: this.canEncrypt,
    };
  }
}
