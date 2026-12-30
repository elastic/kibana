/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiButtonIcon,
  EuiCode,
  EuiFlexGrid,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiNotificationBadge,
  EuiPanel,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useState, type ReactNode } from 'react';
import {
  ABOUT_RELATIONSHIP_TYPE,
  validateDreamingTypes,
  type AiIndexDreamingConfig,
  type DreamingEntities,
  type DreamingEntityType,
  type DreamingFactType,
  type DreamingRelationshipType,
  type DreamingTypesConfig,
} from '../../../../common/dreaming';
import { EntityTypeModal, FactTypeModal, RelationshipTypeModal } from './type_modals';

const learnsNothingMessage = i18n.translate('xpack.contextEngine.dreamingTemplate.applyDisabled', {
  defaultMessage:
    'Add a fact type, or turn on entities and add an entity type, for dreaming to learn something.',
});

const invalidDraftMessage = i18n.translate('xpack.contextEngine.dreamingTemplate.invalidDraft', {
  defaultMessage:
    'A relationship type has an end with no entity types left. Edit it to pick some, or to allow any.',
});

/** The fact, entity and relationship types being edited, before they are saved. */
export interface DreamingConfigDraft {
  facts: DreamingFactType[];
  /** Kept while entities are off, so turning them back on restores them. */
  entities: { nodes: DreamingEntityType[] };
  entitiesEnabled: boolean;
  relationships: DreamingRelationshipType[];
}

/** Builds a draft from a dreaming config; entities default to on when it has entity types. */
export const draftOf = (
  { facts, entities, relationships }: DreamingTypesConfig,
  { entitiesEnabled }: { entitiesEnabled?: boolean } = {}
): DreamingConfigDraft => ({
  facts: facts ?? [],
  entities: { nodes: entities?.nodes ?? [] },
  entitiesEnabled: entitiesEnabled ?? (entities?.nodes ?? []).length > 0,
  relationships: relationships ?? [],
});

/**
 * The draft as the `facts`, `entities` and `relationships` of a dreaming config; entities off is
 * `null`.
 */
export const typesOfDraft = ({
  facts,
  entities,
  entitiesEnabled,
  relationships,
}: DreamingConfigDraft): {
  facts: DreamingFactType[];
  entities: DreamingEntities | null;
  relationships: DreamingRelationshipType[];
} => {
  const enabledEntities = entitiesEnabled && entities.nodes.length > 0 ? entities : null;
  return {
    facts,
    entities: enabledEntities,
    relationships: enabledEntities ? relationships : [],
  };
};

/** Whether a draft builds anything: a fact type, or entities that are on. */
export const draftBuildsAnything = (draft: DreamingConfigDraft): boolean => {
  const { facts, entities } = typesOfDraft(draft);
  return facts.length > 0 || entities !== null;
};

/** Whether a draft's types fit together, such as each relationship end naming existing entity types. */
export const isDraftValid = ({
  facts,
  entities,
  entitiesEnabled,
  relationships,
}: DreamingConfigDraft): boolean =>
  validateDreamingTypes({ facts, ...(entitiesEnabled && { entities, relationships }) }) ===
  undefined;

/** Why a draft can't be saved, or `undefined` when it can. */
export const draftErrorOf = (draft: DreamingConfigDraft): string | undefined => {
  if (!isDraftValid(draft)) {
    return invalidDraftMessage;
  }
  if (!draftBuildsAnything(draft)) {
    return learnsNothingMessage;
  }
  return undefined;
};

/** Whether dreaming is set up: it runs, or it has types to build. */
export const isDreamingSetUp = (dreaming: AiIndexDreamingConfig): boolean =>
  dreaming.enabled || draftBuildsAnything(draftOf(dreaming));

const editLabel = (type: string) =>
  i18n.translate('xpack.contextEngine.dreamingConfig.editAriaLabel', {
    defaultMessage: 'Edit {type}',
    values: { type },
  });

const deleteLabel = (type: string) =>
  i18n.translate('xpack.contextEngine.dreamingConfig.deleteAriaLabel', {
    defaultMessage: 'Delete {type}',
    values: { type },
  });

interface TypeCardProps {
  type: string;
  description?: string;
  footer?: React.ReactNode;
  onEdit?: () => void;
  onDelete?: () => void;
  isDisabled?: boolean;
  'data-test-subj': string;
}

const TypeCard = ({
  type,
  description,
  footer,
  onEdit,
  onDelete,
  isDisabled,
  'data-test-subj': dataTestSubj,
}: TypeCardProps) => (
  <EuiPanel hasBorder paddingSize="m" data-test-subj={dataTestSubj}>
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
      <EuiFlexItem>
        <EuiTitle size="xxs">
          <h4>{type}</h4>
        </EuiTitle>
      </EuiFlexItem>
      {onEdit && (
        <EuiFlexItem grow={false}>
          <EuiToolTip content={editLabel(type)} disableScreenReaderOutput>
            <EuiButtonIcon
              iconType="pencil"
              color="text"
              onClick={onEdit}
              isDisabled={isDisabled}
              aria-label={editLabel(type)}
              data-test-subj={`${dataTestSubj}-edit`}
            />
          </EuiToolTip>
        </EuiFlexItem>
      )}
      {onDelete && (
        <EuiFlexItem grow={false}>
          <EuiToolTip content={deleteLabel(type)} disableScreenReaderOutput>
            <EuiButtonIcon
              iconType="trash"
              color="danger"
              onClick={onDelete}
              isDisabled={isDisabled}
              aria-label={deleteLabel(type)}
              data-test-subj={`${dataTestSubj}-delete`}
            />
          </EuiToolTip>
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
    {description && (
      <>
        <EuiSpacer size="xs" />
        <EuiText size="xs" color="subdued">
          <p>{description}</p>
        </EuiText>
      </>
    )}
    {footer && (
      <>
        <EuiSpacer size="m" />
        {footer}
      </>
    )}
  </EuiPanel>
);

interface SectionProps {
  title: string;
  count: number;
  description: string;
  addLabel: string;
  onAdd?: () => void;
  isDisabled?: boolean;
  emptyMessage: string;
  children: React.ReactNode;
  'data-test-subj': string;
}

const Section = ({
  title,
  count,
  description,
  addLabel,
  onAdd,
  isDisabled,
  emptyMessage,
  children,
  'data-test-subj': dataTestSubj,
}: SectionProps) => (
  <section data-test-subj={dataTestSubj}>
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiTitle size="xxs">
          <h3>{title}</h3>
        </EuiTitle>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiNotificationBadge color="subdued">{count}</EuiNotificationBadge>
      </EuiFlexItem>
      <EuiFlexItem />
      {onAdd && (
        <EuiFlexItem grow={false}>
          <EuiButton
            size="s"
            iconType="plus"
            onClick={onAdd}
            isDisabled={isDisabled}
            data-test-subj={`${dataTestSubj}-add`}
          >
            {addLabel}
          </EuiButton>
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
    <EuiSpacer size="m" />
    <EuiText size="xs" color="subdued">
      <p>{description}</p>
    </EuiText>
    <EuiSpacer size="m" />
    {count === 0 ? (
      <EuiText size="s" color="subdued" data-test-subj={`${dataTestSubj}-empty`}>
        <p>{emptyMessage}</p>
      </EuiText>
    ) : (
      <EuiFlexGrid columns={2} gutterSize="m">
        {children}
      </EuiFlexGrid>
    )}
  </section>
);

type Editing =
  | { kind: 'fact'; index?: number }
  | { kind: 'entity'; index?: number }
  | { kind: 'relationship'; index?: number };

const without = <T,>(items: readonly T[], index: number): T[] =>
  items.filter((_, i) => i !== index);

const replaced = <T,>(items: readonly T[], index: number | undefined, item: T): T[] =>
  index === undefined
    ? [...items, item]
    : items.map((current, i) => (i === index ? item : current));

/** Renames an entity type in the relationship ends that name it, or drops it without a new name. */
const withEntityTypeReplaced = (
  relationships: readonly DreamingRelationshipType[],
  entityType: string,
  replacement?: string
): DreamingRelationshipType[] => {
  const replace = (endTypes: string[]): string[] =>
    replacement === undefined
      ? endTypes.filter((type) => type !== entityType)
      : endTypes.map((type) => (type === entityType ? replacement : type));
  return relationships.map(({ from, to, ...rest }) => ({
    ...rest,
    ...(from && { from: replace(from) }),
    ...(to && { to: replace(to) }),
  }));
};

const anyEntityLabel = i18n.translate('xpack.contextEngine.dreamingConfig.anyEntityType', {
  defaultMessage: 'any entity',
});

const RelationshipEnds = ({ from, to }: Pick<DreamingRelationshipType, 'from' | 'to'>) => {
  if (from?.length === 0 || to?.length === 0) {
    return (
      <EuiText size="xs" color="danger">
        <p>
          {i18n.translate('xpack.contextEngine.dreamingConfig.relationshipEndsEmpty', {
            defaultMessage:
              'An end has no entity types left. Edit it to pick some, or to allow any.',
          })}
        </p>
      </EuiText>
    );
  }
  return (
    <EuiText size="xs">
      <p>
        {i18n.translate('xpack.contextEngine.dreamingConfig.relationshipEnds', {
          defaultMessage: '{from} → {to}',
          values: {
            from: from?.join(', ') ?? anyEntityLabel,
            to: to?.join(', ') ?? anyEntityLabel,
          },
        })}
      </p>
    </EuiText>
  );
};

/** The editor's blocks, for a layout that places them itself. Type sections are null while entities are off. */
export interface DreamingConfigEditorParts {
  facts: ReactNode;
  entitiesSwitchLabel: string;
  renderEntitiesSwitch: (options: { showLabel: boolean }) => ReactNode;
  entityTypes: ReactNode;
  relationshipTypes: ReactNode;
}

interface DreamingConfigEditorProps {
  draft: DreamingConfigDraft;
  onChange?: (draft: DreamingConfigDraft) => void;
  suggestedEntities?: DreamingEntities;
  isDisabled?: boolean;
  /** Replaces the default stacked layout. */
  renderLayout?: (parts: DreamingConfigEditorParts) => ReactNode;
}

/** Edits the fact, entity and relationship types dreaming learns, each type in a modal. */
export const DreamingConfigEditor = ({
  draft,
  onChange,
  suggestedEntities,
  isDisabled = false,
  renderLayout,
}: DreamingConfigEditorProps) => {
  const [editing, setEditing] = useState<Editing>();
  const { facts, entities, entitiesEnabled, relationships } = draft;
  const { nodes } = entities;
  const readOnly = onChange === undefined;
  const update = (next: Partial<DreamingConfigDraft>) => onChange?.({ ...draft, ...next });
  const close = () => setEditing(undefined);

  const toggleEntities = (enabled: boolean) =>
    update({
      entitiesEnabled: enabled,
      ...(enabled &&
        nodes.length === 0 &&
        suggestedEntities && { entities: { nodes: suggestedEntities.nodes } }),
    });

  const takenBy = (types: string[], index: number | undefined) =>
    types.filter((_, i) => i !== index);

  const factsSection = (
    <Section
      title={i18n.translate('xpack.contextEngine.dreamingConfig.factsTitle', {
        defaultMessage: 'Fact types',
      })}
      count={facts.length}
      description={i18n.translate('xpack.contextEngine.dreamingConfig.factsDescription', {
        defaultMessage: 'Statements worth remembering.',
      })}
      addLabel={i18n.translate('xpack.contextEngine.dreamingConfig.addFact', {
        defaultMessage: 'Add fact type',
      })}
      isDisabled={isDisabled}
      onAdd={readOnly ? undefined : () => setEditing({ kind: 'fact' })}
      emptyMessage={i18n.translate('xpack.contextEngine.dreamingConfig.factsEmpty', {
        defaultMessage: 'No fact types yet. Add one for dreaming to start writing facts.',
      })}
      data-test-subj="contextDreamingConfigFacts"
    >
      {facts.map(({ type, description }, index) => (
        <EuiFlexItem key={type}>
          <TypeCard
            type={type}
            description={description}
            isDisabled={isDisabled}
            {...(!readOnly && {
              onEdit: () => setEditing({ kind: 'fact', index }),
              onDelete: () => update({ facts: without(facts, index) }),
            })}
            data-test-subj={`contextDreamingConfigFact-${type}`}
          />
        </EuiFlexItem>
      ))}
    </Section>
  );

  const entitiesSwitchLabel = i18n.translate('xpack.contextEngine.dreamingConfig.entitiesSwitch', {
    defaultMessage: 'Also learn entities and relationships',
  });
  const renderEntitiesSwitch = ({ showLabel }: { showLabel: boolean }) => (
    <EuiSwitch
      label={entitiesSwitchLabel}
      showLabel={showLabel}
      checked={entitiesEnabled}
      disabled={readOnly || isDisabled}
      onChange={(event) => toggleEntities(event.target.checked)}
      data-test-subj="contextDreamingConfigEntitiesSwitch"
    />
  );

  const entityTypesSection = entitiesEnabled ? (
    <Section
      title={i18n.translate('xpack.contextEngine.dreamingConfig.entitiesTitle', {
        defaultMessage: 'Entity types',
      })}
      count={nodes.length}
      description={i18n.translate('xpack.contextEngine.dreamingConfig.entitiesDescription', {
        defaultMessage: 'The key nouns of your domain.',
      })}
      addLabel={i18n.translate('xpack.contextEngine.dreamingConfig.addEntity', {
        defaultMessage: 'Add entity type',
      })}
      isDisabled={isDisabled}
      onAdd={readOnly ? undefined : () => setEditing({ kind: 'entity' })}
      emptyMessage={i18n.translate('xpack.contextEngine.dreamingConfig.entitiesEmpty', {
        defaultMessage: 'No entity types yet. Add one, such as customer or product.',
      })}
      data-test-subj="contextDreamingConfigEntities"
    >
      {nodes.map(({ type, description, attributes = [] }, index) => (
        <EuiFlexItem key={type}>
          <TypeCard
            type={type}
            description={description}
            footer={
              attributes.length > 0 && (
                <EuiFlexGroup gutterSize="xs" wrap responsive={false}>
                  {attributes.map((attribute) => (
                    <EuiFlexItem grow={false} key={attribute}>
                      <EuiCode>{attribute}</EuiCode>
                    </EuiFlexItem>
                  ))}
                </EuiFlexGroup>
              )
            }
            isDisabled={isDisabled}
            {...(!readOnly && {
              onEdit: () => setEditing({ kind: 'entity', index }),
              onDelete: () =>
                update({
                  entities: { nodes: without(nodes, index) },
                  relationships: withEntityTypeReplaced(relationships, type),
                }),
            })}
            data-test-subj={`contextDreamingConfigEntity-${type}`}
          />
        </EuiFlexItem>
      ))}
    </Section>
  ) : null;

  const relationshipTypesSection = entitiesEnabled ? (
    <Section
      title={i18n.translate('xpack.contextEngine.dreamingConfig.relationshipsTitle', {
        defaultMessage: 'Relationship types',
      })}
      count={relationships.length}
      description={i18n.translate('xpack.contextEngine.dreamingConfig.relationshipsDescription', {
        defaultMessage: 'Links between entities.',
      })}
      addLabel={i18n.translate('xpack.contextEngine.dreamingConfig.addRelationship', {
        defaultMessage: 'Add relationship type',
      })}
      isDisabled={isDisabled}
      onAdd={readOnly ? undefined : () => setEditing({ kind: 'relationship' })}
      emptyMessage={i18n.translate('xpack.contextEngine.dreamingConfig.relationshipsEmpty', {
        defaultMessage: 'No relationship types yet. Without one, dreaming links nothing.',
      })}
      data-test-subj="contextDreamingConfigRelationships"
    >
      {relationships.map(({ type, description, from, to }, index) => (
        <EuiFlexItem key={type}>
          <TypeCard
            type={type}
            description={description}
            footer={
              (from !== undefined || to !== undefined) && <RelationshipEnds from={from} to={to} />
            }
            isDisabled={isDisabled}
            {...(!readOnly && {
              onEdit: () => setEditing({ kind: 'relationship', index }),
              onDelete: () => update({ relationships: without(relationships, index) }),
            })}
            data-test-subj={`contextDreamingConfigRelationship-${type}`}
          />
        </EuiFlexItem>
      ))}
    </Section>
  ) : null;

  const parts: DreamingConfigEditorParts = {
    facts: factsSection,
    entitiesSwitchLabel,
    renderEntitiesSwitch,
    entityTypes: entityTypesSection,
    relationshipTypes: relationshipTypesSection,
  };

  return (
    <div data-test-subj="contextDreamingConfigEditor">
      {renderLayout ? (
        renderLayout(parts)
      ) : (
        <>
          {factsSection}
          <EuiHorizontalRule margin="l" />
          {renderEntitiesSwitch({ showLabel: true })}
          {entityTypesSection && (
            <>
              <EuiSpacer size="l" />
              {entityTypesSection}
            </>
          )}
          {relationshipTypesSection && (
            <>
              <EuiHorizontalRule margin="xl" />
              {relationshipTypesSection}
            </>
          )}
        </>
      )}
      {editing?.kind === 'fact' && (
        <FactTypeModal
          initial={editing.index !== undefined ? facts[editing.index] : undefined}
          taken={takenBy(
            facts.map(({ type }) => type),
            editing.index
          )}
          onSave={(fact) => {
            update({ facts: replaced(facts, editing.index, fact) });
            close();
          }}
          onClose={close}
        />
      )}
      {editing?.kind === 'entity' && (
        <EntityTypeModal
          initial={editing.index !== undefined ? nodes[editing.index] : undefined}
          taken={takenBy(
            nodes.map(({ type }) => type),
            editing.index
          )}
          onSave={(entity) => {
            const previous = editing.index !== undefined ? nodes[editing.index] : undefined;
            update({
              entities: { nodes: replaced(nodes, editing.index, entity) },
              ...(previous &&
                previous.type !== entity.type && {
                  relationships: withEntityTypeReplaced(relationships, previous.type, entity.type),
                }),
            });
            close();
          }}
          onClose={close}
        />
      )}
      {editing?.kind === 'relationship' && (
        <RelationshipTypeModal
          initial={editing.index !== undefined ? relationships[editing.index] : undefined}
          taken={[
            ABOUT_RELATIONSHIP_TYPE,
            ...takenBy(
              relationships.map(({ type }) => type),
              editing.index
            ),
          ]}
          entityTypes={nodes.map(({ type }) => type)}
          onSave={(relationship) => {
            update({ relationships: replaced(relationships, editing.index, relationship) });
            close();
          }}
          onClose={close}
        />
      )}
    </div>
  );
};
