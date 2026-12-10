/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEmpty, once } from 'lodash';
import { useEffect } from 'react';
import { getUserConversationsExist, useAssistantContext } from '@kbn/elastic-assistant';
import { APP_ID } from '../../../common';
import { LOCAL_STORAGE_KEY } from '../helpers';
import { createConversations } from './create_conversation';
import { useKibana } from '../../common/lib/kibana';
import { licenseService } from '../../common/hooks/use_license';

export const useMigrateConversationsFromLocalStorage = () => {
  const hasEnterpriseLicense = licenseService.isEnterprise();
  const { assistantAvailability, currentUser } = useAssistantContext();
  const { http, notifications, storage } = useKibana().services;

  useEffect(() => {
    const migrateConversationsFromLocalStorage = once(async () => {
      if (isEmpty(storage.get(`${APP_ID}.${LOCAL_STORAGE_KEY}`))) {
        return;
      }
      if (
        hasEnterpriseLicense &&
        assistantAvailability.isAssistantEnabled &&
        assistantAvailability.hasAssistantPrivilege
      ) {
        const conversationsExist = await getUserConversationsExist({
          http,
        });
        if (!conversationsExist) {
          await createConversations(notifications, http, storage, currentUser);
        }
      }
    });
    migrateConversationsFromLocalStorage();
  }, [
    assistantAvailability.hasAssistantPrivilege,
    assistantAvailability.isAssistantEnabled,
    currentUser,
    hasEnterpriseLicense,
    http,
    notifications,
    storage,
  ]);
};

export const MigrateConversationsFromLocalStorage = () => {
  useMigrateConversationsFromLocalStorage();
  return null;
};
