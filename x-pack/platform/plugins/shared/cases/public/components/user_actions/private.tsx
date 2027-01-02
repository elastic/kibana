/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { SnakeToCamelCase } from '../../../common/types';
import type { PrivateUserAction } from '../../../common/types/domain';
import { createCommonUpdateUserActionBuilder } from './common';
import type { UserActionBuilder } from './types';

const MADE_PRIVATE = i18n.translate('xpack.cases.userActions.private.madePrivate', {
  defaultMessage: 'made the case private',
});

const MADE_PUBLIC = i18n.translate('xpack.cases.userActions.private.madePublic', {
  defaultMessage: 'made the case public',
});

export const createPrivateUserActionBuilder: UserActionBuilder = ({
  userAction,
  userProfiles,
  handleOutlineComment,
}) => ({
  build: () => {
    const privateUserAction = userAction as SnakeToCamelCase<PrivateUserAction>;
    const commonBuilder = createCommonUpdateUserActionBuilder({
      userProfiles,
      userAction,
      handleOutlineComment,
      label: privateUserAction.payload.private ? MADE_PRIVATE : MADE_PUBLIC,
      icon: 'lock',
    });

    return commonBuilder.build();
  },
});
