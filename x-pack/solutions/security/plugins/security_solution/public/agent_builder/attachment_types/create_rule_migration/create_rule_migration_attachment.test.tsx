/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render } from '@testing-library/react';
import { docLinksServiceMock } from '@kbn/core/public/mocks';
import { ActionButtonType } from '@kbn/agent-builder-browser/attachments';
import { TestProviders } from '../../../common/mock/test_providers';
import { SecurityAgentBuilderAttachments } from '../../../../common/constants';
import {
  createCreateRuleMigrationAttachmentDefinition,
  type CreateRuleMigrationAttachment,
} from './create_rule_migration_attachment';

const definition = createCreateRuleMigrationAttachmentDefinition({
  docLinks: docLinksServiceMock.createStartContract(),
  resolveSecurityCanvasContext: jest.fn(() => new Promise(() => {})),
});

const card = (origin?: string): CreateRuleMigrationAttachment => ({
  id: 'card-1',
  type: SecurityAgentBuilderAttachments.createRuleMigration,
  data: {},
  ...(origin ? { origin } : {}),
});

const buttons = (attachment: CreateRuleMigrationAttachment, openCanvas?: () => void) =>
  definition.getActionButtons!({
    attachment,
    isSidebar: false,
    isCanvas: !openCanvas,
    openCanvas,
    updateOrigin: jest.fn(),
  });

describe('create rule migration attachment UI', () => {
  it('should offer Create migration on a new card', () => {
    const openCanvas = jest.fn();
    expect(buttons(card(), openCanvas)).toEqual([
      expect.objectContaining({
        label: 'Create migration',
        type: ActionButtonType.PRIMARY,
        handler: openCanvas,
      }),
    ]);
  });

  it('should offer Continue setup once a migration is linked', () => {
    expect(buttons(card('migration-1'), jest.fn())[0].label).toBe('Continue setup');
  });

  it('should have no static buttons inside the canvas', () => {
    expect(buttons(card())).toEqual([]);
  });

  it('should show the upload panel on a new card', async () => {
    const { findByTestId } = render(
      definition.renderInlineContent!({ attachment: card(), isSidebar: false }),
      { wrapper: TestProviders }
    );
    expect(await findByTestId('ruleMigrationReadMore')).toBeInTheDocument();
  });

  it('should show the created state once a migration is linked', async () => {
    const { findByTestId } = render(
      definition.renderInlineContent!({ attachment: card('migration-1'), isSidebar: false }),
      { wrapper: TestProviders }
    );
    expect(await findByTestId('createRuleMigrationCardCreated')).toBeInTheDocument();
  });
});
