/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PublicMethodsOf } from '@kbn/utility-types';
import { lazyObject } from '@kbn/lazy-object';
import type {
  AlertService,
  CaseConfigureService,
  CasesService,
  CaseUserActionService,
  ConnectorMappingsService,
  AttachmentService,
  TemplatesService,
  FieldDefinitionsService,
  ObservableService,
} from '.';
import type { AttachmentGetter } from './attachments/operations/get';
import type { DeleteAttachmentArgs } from './attachments/types';
import type { LicensingService } from './licensing';
import type { EmailNotificationService } from './notifications/email_notification_service';
import type { ObservableGetter } from './observables/operations/get';
import type { UserActionPersister } from './user_actions/operations/create';
import type { UserActionFinder } from './user_actions/operations/find';

interface UserActionServiceOperations {
  creator: CaseUserActionPersisterServiceMock;
  finder: CaseUserActionFinderServiceMock;
}

interface AttachmentServiceOperations {
  getter: AttachmentGetterServiceMock;
}

interface ObservableServiceOperations {
  getter: ObservableGetterServiceMock;
}

export type AttachmentGetterServiceMock = jest.Mocked<AttachmentGetter>;
export type ObservableGetterServiceMock = jest.Mocked<ObservableGetter>;

export type CaseServiceMock = jest.Mocked<CasesService>;
export type CaseConfigureServiceMock = jest.Mocked<CaseConfigureService>;
export type ConnectorMappingsServiceMock = jest.Mocked<ConnectorMappingsService>;
export type CaseUserActionServiceMock = jest.Mocked<
  CaseUserActionService & UserActionServiceOperations
>;
export type CaseUserActionPersisterServiceMock = jest.Mocked<UserActionPersister>;
export type CaseUserActionFinderServiceMock = jest.Mocked<UserActionFinder>;
export type AlertServiceMock = jest.Mocked<AlertService>;
export type AttachmentServiceMock = jest.Mocked<AttachmentService & AttachmentServiceOperations>;
export type LicensingServiceMock = jest.Mocked<LicensingService>;
export type NotificationServiceMock = jest.Mocked<EmailNotificationService>;
export type TemplatesServiceMock = jest.Mocked<TemplatesService>;
export type FieldDefinitionsServiceMock = jest.Mocked<FieldDefinitionsService>;
export type ObservableServiceMock = jest.Mocked<ObservableService & ObservableServiceOperations>;

export const createCaseServiceMock = (): CaseServiceMock => {
  const service: PublicMethodsOf<CaseServiceMock> = lazyObject({
    deleteCase: jest.fn(),
    findCases: jest.fn(),
    getAllCaseComments: jest.fn(),
    getCase: jest.fn(),
    getCases: jest.fn(),
    getCaseStatuses: jest.fn(),
    getCaseIdsByAlertId: jest.fn(),
    getResolveCase: jest.fn(),
    getTags: jest.fn(),
    getReporters: jest.fn(),
    createCase: jest.fn(),
    bulkCreateCases: jest.fn(),
    patchCase: jest.fn(),
    patchCases: jest.fn(),
    findCasesGroupedByID: jest.fn(),
    searchCasesGroupedByID: jest.fn(),
    searchCasesPage: jest.fn().mockResolvedValue({ cases: [], total: 0 }),
    countCasesByObservableKeys: jest
      .fn()
      .mockImplementation(async ({ keys }: { keys: unknown[] }) => keys.map(() => 0)),
    getCaseStatusStats: jest.fn(),
    executeAggregations: jest.fn(),
    bulkDeleteCaseEntities: jest.fn(),
    getCategories: jest.fn(),
    getCaseIdsByAttachmentSearch: jest.fn(),
    searchCases: jest.fn(),
  });

  // the cast here is required because jest.Mocked tries to include private members and would throw an error
  return service as unknown as CaseServiceMock;
};

export const createConfigureServiceMock = (): CaseConfigureServiceMock => {
  const service: PublicMethodsOf<CaseConfigureService> = lazyObject({
    delete: jest.fn(),
    get: jest.fn(),
    find: jest.fn(),
    patch: jest.fn(),
    post: jest.fn(),
  });

  // the cast here is required because jest.Mocked tries to include private members and would throw an error
  return service as unknown as CaseConfigureServiceMock;
};

export const connectorMappingsServiceMock = (): ConnectorMappingsServiceMock => {
  const service: PublicMethodsOf<ConnectorMappingsService> = lazyObject({
    find: jest.fn(),
    post: jest.fn(),
    update: jest.fn(),
  });

  // the cast here is required because jest.Mocked tries to include private members and would throw an error
  return service as unknown as ConnectorMappingsServiceMock;
};

const createUserActionPersisterServiceMock = (): CaseUserActionPersisterServiceMock => {
  const service: PublicMethodsOf<UserActionPersister> = lazyObject({
    bulkAuditLogCaseDeletion: jest.fn(),
    bulkCreateUpdateCase: jest.fn(),
    buildUserActions: jest.fn(),
    addSyncedAlertsCountToUserActions: jest.fn(),
    bulkCreateAttachmentDeletion: jest.fn(),
    bulkCreateAttachmentBulkDeletion: jest.fn(),
    bulkCreateAttachmentCreation: jest.fn(),
    createUserAction: jest.fn(),
    bulkCreateUserAction: jest.fn(),
  });

  return service as unknown as CaseUserActionPersisterServiceMock;
};

const createUserActionFinderServiceMock = (): CaseUserActionFinderServiceMock => {
  const service: PublicMethodsOf<UserActionFinder> = {
    find: jest.fn(),
    findAll: jest.fn(),
    findStatusChanges: jest.fn(),
    decodeUserActions: jest.fn((userActions) => userActions),
  };

  return service as unknown as CaseUserActionFinderServiceMock;
};

type FakeUserActionService = PublicMethodsOf<CaseUserActionService> & UserActionServiceOperations;

export const createUserActionServiceMock = (): CaseUserActionServiceMock => {
  const service: FakeUserActionService = lazyObject({
    creator: createUserActionPersisterServiceMock(),
    finder: createUserActionFinderServiceMock(),
    getConnectorFieldsBeforeLatestPush: jest.fn(),
    getMostRecentUserAction: jest.fn(),
    getCaseConnectorInformation: jest.fn(),
    getAll: jest.fn(),
    getUniqueConnectors: jest.fn(),
    getUserActionIdsForCases: jest.fn(),
    getMultipleCasesUserActionsTotal: jest.fn(),
    getCaseUserActionStats: jest.fn(),
    getUsers: jest.fn(),
  });

  // the cast here is required because jest.Mocked tries to include private members and would throw an error
  return service as unknown as CaseUserActionServiceMock;
};

export const createAlertServiceMock = (): AlertServiceMock => {
  const service: PublicMethodsOf<AlertService> = lazyObject({
    updateAlertsStatus: jest.fn(),
    getAlerts: jest.fn(),
    executeAggregations: jest.fn(),
    bulkUpdateCases: jest.fn(),
    ensureAlertsAuthorized: jest.fn(),
    ensureAttacksAuthorized: jest.fn(),
    ensureDocumentsExist: jest.fn(),
    confirmAlertIndices: jest.fn(),
    removeCaseIdFromAlerts: jest.fn(),
    removeCaseIdsFromAllAlerts: jest.fn(),
  });

  // the cast here is required because jest.Mocked tries to include private members and would throw an error
  return service as unknown as AlertServiceMock;
};

const createAttachmentGetterServiceMock = (): AttachmentGetterServiceMock => {
  const service: PublicMethodsOf<AttachmentGetter> = lazyObject({
    get: jest.fn(),
    bulkGetForDeletion: jest.fn(),
    bulkGetForDeletionByType: jest.fn(),
    bulkGet: jest.fn(),
    getAllDocumentsAttachedToCase: jest.fn(),
    getUnifiedAttachmentsByTypes: jest.fn().mockResolvedValue([]),
    getCaseAttatchmentStats: jest.fn(),
    getAttachmentIdsForCases: jest.fn(),
    getFileAttachmentsForDeletion: jest.fn(),
    getCaseAttachmentsForDeletion: jest.fn(),
    getAllAlertIds: jest.fn(),
    getCaseIdsByAttachmentIds: jest.fn(),
    getAttachedAttackIds: jest.fn().mockResolvedValue(new Set()),
    getAllEventIds: jest.fn(),
  });

  return service as unknown as AttachmentGetterServiceMock;
};

type FakeAttachmentService = PublicMethodsOf<AttachmentService> & AttachmentServiceOperations;

export const createAttachmentServiceMock = (): AttachmentServiceMock => {
  const service: FakeAttachmentService = lazyObject({
    getter: createAttachmentGetterServiceMock(),
    bulkDelete: jest
      .fn()
      .mockImplementation(async ({ savedObjectIds }: DeleteAttachmentArgs) => savedObjectIds),
    create: jest.fn(),
    bulkCreate: jest.fn(),
    update: jest.fn(),
    bulkUpdate: jest.fn(),
    find: jest.fn(),
    countAlertsAttachedToCase: jest.fn(),
    countAlertsWithinCase: jest.fn(),
    countPersistableStateAndExternalReferenceAttachments: jest.fn(),
  });

  // the cast here is required because jest.Mocked tries to include private members and would throw an error
  return service as unknown as AttachmentServiceMock;
};

export const createLicensingServiceMock = (): LicensingServiceMock => {
  const service: PublicMethodsOf<LicensingService> = lazyObject({
    notifyUsage: jest.fn(),
    getLicenseInformation: jest.fn(),
    isAtLeast: jest.fn(),
    isAtLeastPlatinum: jest.fn().mockReturnValue(true),
    isAtLeastGold: jest.fn(),
    isAtLeastEnterprise: jest.fn(),
  });

  // the cast here is required because jest.Mocked tries to include private members and would throw an error
  return service as unknown as LicensingServiceMock;
};

export const createNotificationServiceMock = (): NotificationServiceMock => {
  const service: PublicMethodsOf<EmailNotificationService> = lazyObject({
    notifyAssignees: jest.fn(),
    bulkNotifyAssignees: jest.fn(),
  });

  // the cast here is required because jest.Mocked tries to include private members and would throw an error
  return service as unknown as NotificationServiceMock;
};

export const createTemplatesServiceMock = (): TemplatesServiceMock => {
  const service: PublicMethodsOf<TemplatesService> = lazyObject({
    getAllTemplates: jest.fn(),
    getTemplate: jest.fn(),
    createTemplate: jest.fn(),
    updateTemplate: jest.fn(),
    incrementUsageStats: jest.fn(),
    deleteTemplate: jest.fn(),
    validateWriteInput: jest.fn(),
    getTags: jest.fn(),
    getAuthors: jest.fn(),
    getTemplateVersionsForExtendedFieldSearch: jest.fn().mockResolvedValue([]),
    getActiveTemplatesReferencingField: jest.fn().mockResolvedValue([]),
  });

  // the cast here is required because jest.Mocked tries to include private members and would throw an error
  return service as unknown as TemplatesServiceMock;
};

export const createFieldDefinitionsServiceMock = (): FieldDefinitionsServiceMock => {
  const service: PublicMethodsOf<FieldDefinitionsService> = lazyObject({
    getFieldDefinitions: jest.fn().mockResolvedValue({ fieldDefinitions: [], total: 0 }),
    getGlobalFieldDefinitionsForSearch: jest.fn().mockResolvedValue([]),
    getFieldDefinition: jest.fn(),
    getFieldDefinitionSavedObjects: jest.fn().mockResolvedValue([]),
    createFieldDefinition: jest.fn(),
    setLegacyKey: jest.fn(),
    updateFieldDefinition: jest.fn(),
    deleteFieldDefinition: jest.fn(),
    assertFieldDefinitionIsValid: jest.fn(),
  });

  return service as unknown as FieldDefinitionsServiceMock;
};

const createObservableGetterServiceMock = (): ObservableGetterServiceMock => {
  const service: PublicMethodsOf<ObservableGetter> = lazyObject({
    getForCase: jest.fn().mockImplementation(async (_caseId: string, ids: string[]) => ({
      found: [],
      missingIds: ids,
    })),
    countForCase: jest.fn().mockResolvedValue(0),
    findIdsForCases: jest.fn().mockResolvedValue([]),
    findExisting: jest.fn().mockResolvedValue([]),
    findPage: jest.fn().mockResolvedValue({ items: [], total: 0 }),
    findCaseIdsByValuePrefix: jest.fn().mockResolvedValue([]),
    getKeysForCase: jest.fn().mockResolvedValue([]),
    countCasesByKeys: jest
      .fn()
      .mockImplementation(async ({ keys }: { keys: unknown[] }) => keys.map(() => 0)),
    findCasesByKeys: jest.fn().mockResolvedValue({ cases: [], capped: false }),
    getMatchesForCases: jest.fn().mockResolvedValue(new Map()),
    getPreviews: jest.fn().mockResolvedValue(new Map()),
  });

  return service as unknown as ObservableGetterServiceMock;
};

/** Makes `getPreviews` behave as the getter does when its search fails. */
export const mockObservablesPreviewSearchFailure = ({
  getter,
}: Pick<ObservableServiceMock, 'getter'>): void => {
  getter.getPreviews.mockImplementation(async (_cases, { ignoreErrors = false } = {}) => {
    if (ignoreErrors) {
      return new Map();
    }
    throw new Error('search failed');
  });
};

type FakeObservableService = PublicMethodsOf<ObservableService> & ObservableServiceOperations;

export const createObservableServiceMock = (): ObservableServiceMock => {
  const service: FakeObservableService = lazyObject({
    getter: createObservableGetterServiceMock(),
    bulkCreate: jest.fn(),
    update: jest.fn(),
    bulkDelete: jest
      .fn()
      .mockImplementation(
        async (observables: Parameters<ObservableService['bulkDelete']>[0]) => observables.length
      ),
    deleteForDeletedCases: jest.fn().mockResolvedValue(undefined),
  });

  return service as unknown as ObservableServiceMock;
};
