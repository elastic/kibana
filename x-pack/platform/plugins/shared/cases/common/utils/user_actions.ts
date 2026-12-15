/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SnakeToCamelCase } from '../types';
import type {
  CommentUserAction,
  ConnectorUserAction,
  CreateCaseUserAction,
  PushedUserAction,
  UserActionType,
} from '../types/domain';
import { UserActionTypes } from '../types/domain';

type SnakeCaseOrCamelCaseUserAction<
  T extends 'snakeCase' | 'camelCase',
  S,
  C,
> = T extends 'snakeCase' ? S : C;

export const isConnectorUserAction = (userAction: unknown): userAction is ConnectorUserAction =>
  (userAction as ConnectorUserAction)?.type === UserActionTypes.connector &&
  (userAction as ConnectorUserAction)?.payload?.connector != null;

export const isPushedUserAction = <T extends 'snakeCase' | 'camelCase' = 'snakeCase'>(
  userAction: unknown
): userAction is SnakeCaseOrCamelCaseUserAction<
  T,
  PushedUserAction,
  SnakeToCamelCase<PushedUserAction>
> =>
  (userAction as PushedUserAction)?.type === UserActionTypes.pushed &&
  (userAction as PushedUserAction)?.payload?.externalService != null;

export const isCommentUserAction = (userAction: unknown): userAction is CommentUserAction =>
  (userAction as CommentUserAction)?.type === UserActionTypes.comment &&
  (userAction as CommentUserAction)?.payload?.comment != null;

export const isCreateCaseUserAction = (userAction: unknown): userAction is CreateCaseUserAction =>
  (userAction as CreateCaseUserAction)?.type === UserActionTypes.create_case &&
  /**
   * Connector is needed in various places across the application where
   * the isCreateCaseUserAction is being used.
   * Migrations should add the connector payload if it is
   * missing.
   */
  (userAction as CreateCaseUserAction)?.payload?.connector != null;

export const isUserActionType = (field: string): field is UserActionType =>
  UserActionTypes[field as UserActionType] != null;
