/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiButtonGroup,
  EuiButtonIcon,
  EuiCheckbox,
  EuiCodeBlock,
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiModal,
  EuiModalBody,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiPopover,
  EuiRadioGroup,
  EuiSpacer,
  EuiText,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import * as i18n from './translations';

export interface ToolbarField {
  id: string;
  label: string;
}

export type SortDirection = 'asc' | 'desc';
export interface ToolbarSort {
  field: string;
  direction: SortDirection;
}
/** Fields the table can be grouped by. Up to 3 can be combined. */
export type GroupField =
  | 'verdict'
  | 'status'
  | 'submittedBy'
  | 'environment'
  | 'fileType'
  | 'fileName'
  | 'sha256'
  | 'submitted';
export const MAX_GROUPINGS = 3;

export const GROUP_FIELDS: Array<{ id: GroupField; label: string }> = [
  { id: 'verdict', label: i18n.COLUMN_VERDICT },
  { id: 'status', label: i18n.COLUMN_STATUS },
  { id: 'submittedBy', label: i18n.COLUMN_DETONATION },
  { id: 'environment', label: i18n.COLUMN_ENVIRONMENT },
  { id: 'fileType', label: i18n.GROUP_FILE_TYPE },
];
export const CUSTOM_GROUP_FIELDS: Array<{ id: GroupField; label: string }> = [
  { id: 'fileName', label: i18n.COLUMN_FILE },
  { id: 'sha256', label: i18n.COLUMN_HASH },
  { id: 'submitted', label: i18n.GROUP_SUBMITTED_DAY },
];
export type Density = 'normal' | 'compact';

interface ToolbarProps {
  /** Columns that can be shown or hidden. */
  fields: ToolbarField[];
  visibleIds: string[];
  onVisibleIdsChange: (ids: string[]) => void;
  /** Columns the table can be sorted by. */
  sortFields: ToolbarField[];
  sort: ToolbarSort | null;
  onSortChange: (sort: ToolbarSort | null) => void;
  count: number;
  lastUpdated: number;
  now: number;
  groupBy: GroupField[];
  onGroupByChange: (groupBy: GroupField[]) => void;
  density: Density;
  onDensityChange: (density: Density) => void;
  isFullScreen: boolean;
  onToggleFullScreen: () => void;
  onExport: () => void;
  /** What the Inspect modal shows: the current search, filters, sort and grouping. */
  inspectContent: unknown;
}

type IconName = 'columns' | 'sort' | 'fields' | 'inspect' | 'export' | 'keyboard' | 'settings' | 'fullscreen' | 'exitFullscreen';

/** Inline icons, so the toolbar never depends on the icon loader. */
const ToolbarIcon = ({ name }: { name: IconName }) => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {name === 'columns' && (
      <>
        <rect x="2" y="3" width="12" height="10" rx="1" />
        <path d="M2 6.5h12M6.5 6.5V13M10 6.5V13" />
      </>
    )}
    {name === 'sort' && <path d="M5 2.5v11M2.5 5 5 2.5 7.5 5M11 13.5v-11M8.5 11l2.5 2.5 2.5-2.5" />}
    {name === 'fields' && (
      <>
        <rect x="2.5" y="2" width="11" height="12" rx="1" />
        <path d="M6 2v12M8 5.5h4M8 8h4M8 10.5h4" />
      </>
    )}
    {name === 'inspect' && (
      <>
        <path d="M13 8.5V3a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h5" />
        <circle cx="11" cy="11" r="2.5" />
        <path d="m13 13 2 2M5 5.5h5M5 8h3" />
      </>
    )}
    {name === 'export' && <path d="M8 10V2M5 4.5 8 1.5l3 3M2.5 9v4.5h11V9" />}
    {name === 'keyboard' && (
      <>
        <rect x="1.5" y="4" width="13" height="8" rx="1" />
        <path d="M4 6.5h.01M6.5 6.5h.01M9 6.5h.01M11.5 6.5h.01M4.5 9.5h7" />
      </>
    )}
    {name === 'settings' && (
      <>
        <path d="M2 4.5h6M11 4.5h3M2 11.5h3M8 11.5h6" />
        <circle cx="9.5" cy="4.5" r="1.5" />
        <circle cx="6.5" cy="11.5" r="1.5" />
      </>
    )}
    {name === 'fullscreen' && <path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" />}
    {name === 'exitFullscreen' && <path d="M6 2v4H2M14 6h-4V2M10 14v-4h4M2 10h4v4" />}
  </svg>
);

const ToolbarButton = ({
  icon,
  children,
  badge,
  onClick,
  testId,
}: {
  icon: IconName;
  children: React.ReactNode;
  badge?: number;
  onClick: () => void;
  testId: string;
}) => (
  <EuiButtonEmpty
    size="xs"
    color="primary"
    onClick={onClick}
    data-test-subj={testId}
    css={{ '.euiButtonEmpty__content': { gap: 6 } }}
  >
    <span css={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <ToolbarIcon name={icon} />
      {children}
      {badge !== undefined && <EuiBadge color="hollow">{badge}</EuiBadge>}
    </span>
  </EuiButtonEmpty>
);

const IconOnlyButton = ({
  icon,
  label,
  onClick,
  testId,
}: {
  icon: IconName;
  label: string;
  onClick: () => void;
  testId: string;
}) => (
  <EuiButtonIcon
    iconType={() => <ToolbarIcon name={icon} />}
    size="xs"
    color="text"
    aria-label={label}
    title={label}
    onClick={onClick}
    data-test-subj={testId}
  />
);

const formatUpdated = (lastUpdated: number, now: number) => {
  const seconds = Math.max(0, Math.round((now - lastUpdated) / 1000));
  if (seconds < 10) return i18n.UPDATED_JUST_NOW;
  if (seconds < 60) return i18n.UPDATED_SECONDS_AGO(seconds);
  return i18n.UPDATED_MINUTES_AGO(Math.floor(seconds / 60));
};

const FieldsPopover = memo(
  ({
    label,
    icon,
    fields,
    visibleIds,
    onChange,
    searchable,
    showBadge,
    testId,
  }: {
    label: string;
    icon: IconName;
    fields: ToolbarField[];
    visibleIds: string[];
    onChange: (ids: string[]) => void;
    searchable?: boolean;
    showBadge?: boolean;
    testId: string;
  }) => {
    const [isOpen, setIsOpen] = useState(false);
    const [query, setQuery] = useState('');
    const idPrefix = useGeneratedHtmlId({ prefix: testId });
    const shown = fields.filter((f) => f.label.toLowerCase().includes(query.trim().toLowerCase()));
    return (
      <EuiPopover
        isOpen={isOpen}
        closePopover={() => setIsOpen(false)}
        anchorPosition="downLeft"
        panelPaddingSize="s"
        button={
          <ToolbarButton
            icon={icon}
            badge={showBadge ? visibleIds.length : undefined}
            onClick={() => setIsOpen((open) => !open)}
            testId={testId}
          >
            {label}
          </ToolbarButton>
        }
      >
        <div css={{ minWidth: 220 }}>
          {searchable && (
            <>
              <EuiFieldSearch
                compressed
                fullWidth
                placeholder={i18n.TOOLBAR_FIND_FIELD}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label={i18n.TOOLBAR_FIND_FIELD}
              />
              <EuiSpacer size="s" />
            </>
          )}
          {shown.map((field) => (
            <div key={field.id} css={{ padding: '2px 4px' }}>
              <EuiCheckbox
                id={`${idPrefix}-${field.id}`}
                label={field.label}
                checked={visibleIds.includes(field.id)}
                onChange={(e) =>
                  onChange(
                    e.target.checked
                      ? fields.map((f) => f.id).filter((id) => id === field.id || visibleIds.includes(id))
                      : visibleIds.filter((id) => id !== field.id)
                  )
                }
              />
            </div>
          ))}
        </div>
      </EuiPopover>
    );
  }
);
FieldsPopover.displayName = 'FieldsPopover';

const CheckIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m3 8.5 3.2 3.2L13 5" />
  </svg>
);
const ChevronSvg = ({ direction }: { direction: 'right' | 'left' | 'down' }) => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {direction === 'right' && <path d="m6 3.5 4.5 4.5L6 12.5" />}
    {direction === 'left' && <path d="M10 3.5 5.5 8l4.5 4.5" />}
    {direction === 'down' && <path d="m3.5 6 4.5 4.5L12.5 6" />}
  </svg>
);

/** One row of the grouping menu: a check column, the label and an optional trailing icon. */
const MenuRow = ({
  label,
  checked,
  disabled,
  onClick,
  trailing,
  testId,
}: {
  label: string;
  checked?: boolean;
  disabled?: boolean;
  onClick: () => void;
  trailing?: React.ReactNode;
  testId?: string;
}) => {
  const { euiTheme } = useEuiTheme();
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      data-test-subj={testId}
      css={{
        display: 'flex',
        alignItems: 'center',
        width: '100%',
        gap: euiTheme.size.m,
        padding: `${euiTheme.size.s} ${euiTheme.size.m}`,
        border: 0,
        background: 'transparent',
        textAlign: 'left',
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.5 : 1,
        color: euiTheme.colors.text,
        fontSize: euiTheme.size.base,
        '&:hover:not(:disabled)': { background: euiTheme.colors.lightestShade },
      }}
    >
      <span css={{ width: 16, display: 'inline-flex' }}>{checked ? <CheckIcon /> : null}</span>
      <span css={{ flex: 1 }}>{label}</span>
      {trailing}
    </button>
  );
};

/** Menu to pick up to 3 fields to group the table by, with a submenu of more fields. */
const GroupByMenu = ({
  groupBy,
  onChange,
}: {
  groupBy: GroupField[];
  onChange: (groupBy: GroupField[]) => void;
}) => {
  const [view, setView] = useState<'main' | 'custom'>('main');
  const { euiTheme } = useEuiTheme();
  const toggle = (id: GroupField) =>
    onChange(groupBy.includes(id) ? groupBy.filter((g) => g !== id) : [...groupBy, id]);
  const isFull = groupBy.length >= MAX_GROUPINGS;
  const renderField = (field: { id: GroupField; label: string }) => (
    <MenuRow
      key={field.id}
      label={field.label}
      checked={groupBy.includes(field.id)}
      disabled={isFull && !groupBy.includes(field.id)}
      onClick={() => toggle(field.id)}
      testId={`detonateGroup-${field.id}`}
    />
  );
  return (
    <div css={{ minWidth: 260, padding: `${euiTheme.size.s} 0` }} data-test-subj="detonateGroupMenu">
      {view === 'main' ? (
        <>
          <EuiText size="s" css={{ padding: `${euiTheme.size.s} ${euiTheme.size.m}` }}>
            <strong>{i18n.GROUP_SELECT_UP_TO(MAX_GROUPINGS)}</strong>
          </EuiText>
          <MenuRow
            label={i18n.GROUP_NONE}
            checked={groupBy.length === 0}
            onClick={() => onChange([])}
            testId="detonateGroup-none"
          />
          {GROUP_FIELDS.map(renderField)}
          <MenuRow
            label={i18n.GROUP_CUSTOM_FIELD}
            onClick={() => setView('custom')}
            trailing={<ChevronSvg direction="right" />}
            testId="detonateGroup-custom"
          />
        </>
      ) : (
        <>
          <button
            type="button"
            onClick={() => setView('main')}
            css={{
              display: 'flex',
              alignItems: 'center',
              gap: euiTheme.size.s,
              width: '100%',
              padding: `${euiTheme.size.s} ${euiTheme.size.m}`,
              border: 0,
              background: 'transparent',
              cursor: 'pointer',
              fontWeight: euiTheme.font.weight.bold,
              fontSize: euiTheme.size.base,
              color: euiTheme.colors.text,
            }}
          >
            <ChevronSvg direction="left" />
            {i18n.GROUP_CUSTOM_FIELD}
          </button>
          {CUSTOM_GROUP_FIELDS.map(renderField)}
        </>
      )}
    </div>
  );
};

const SHORTCUTS: Array<[string, string]> = [
  ['/', i18n.SHORTCUT_SEARCH],
  ['Esc', i18n.SHORTCUT_EXIT_FULL_SCREEN],
];

/**
 * Toolbar above the detonations table, like the one above the alerts table: columns, sort fields,
 * count and fields on the left; inspect, last update, grouping, export, shortcuts, display
 * settings and full screen on the right.
 */
export const DetonateTableToolbar = memo((props: ToolbarProps) => {
  const { euiTheme } = useEuiTheme();
  const [openPopover, setOpenPopover] = useState<'sort' | 'group' | 'shortcuts' | 'display' | null>(
    null
  );
  const [isInspectOpen, setIsInspectOpen] = useState(false);
  const toggle = (name: NonNullable<typeof openPopover>) =>
    setOpenPopover((current) => (current === name ? null : name));
  const sortLabel = useMemo(
    () => props.sortFields.find((f) => f.id === props.sort?.field)?.label,
    [props.sortFields, props.sort]
  );
  const groupLabel =
    props.groupBy.length === 0
      ? i18n.GROUP_NONE
      : props.groupBy
          .map((id) => [...GROUP_FIELDS, ...CUSTOM_GROUP_FIELDS].find((f) => f.id === id)?.label)
          .join(', ');

  return (
    <>
      <EuiFlexGroup
        alignItems="center"
        gutterSize="xs"
        responsive={false}
        wrap
        css={{ padding: `${euiTheme.size.xs} 0` }}
        data-test-subj="detonateTableToolbar"
      >
        <EuiFlexItem grow={false}>
          <FieldsPopover
            label={i18n.TOOLBAR_COLUMNS}
            icon="columns"
            fields={props.fields}
            visibleIds={props.visibleIds}
            onChange={props.onVisibleIdsChange}
            showBadge
            testId="detonateToolbarColumns"
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiPopover
            isOpen={openPopover === 'sort'}
            closePopover={() => setOpenPopover(null)}
            anchorPosition="downLeft"
            panelPaddingSize="s"
            button={
              <ToolbarButton
                icon="sort"
                badge={props.sort ? 1 : 0}
                onClick={() => toggle('sort')}
                testId="detonateToolbarSort"
              >
                {i18n.TOOLBAR_SORT_FIELDS}
              </ToolbarButton>
            }
          >
            <div css={{ minWidth: 240 }}>
              <EuiRadioGroup
                compressed
                name="detonateSortField"
                legend={{ children: i18n.TOOLBAR_SORT_FIELDS, display: 'hidden' }}
                options={props.sortFields.map((f) => ({ id: f.id, label: f.label }))}
                idSelected={props.sort?.field}
                onChange={(id) =>
                  props.onSortChange({ field: id, direction: props.sort?.direction ?? 'asc' })
                }
              />
              <EuiSpacer size="s" />
              <EuiButtonGroup
                isFullWidth
                buttonSize="compressed"
                legend={i18n.TOOLBAR_SORT_DIRECTION}
                options={[
                  { id: 'asc', label: i18n.SORT_ASCENDING },
                  { id: 'desc', label: i18n.SORT_DESCENDING },
                ]}
                idSelected={props.sort?.direction ?? 'asc'}
                isDisabled={!props.sort}
                onChange={(id) =>
                  props.sort && props.onSortChange({ field: props.sort.field, direction: id as SortDirection })
                }
              />
              {props.sort && (
                <>
                  <EuiSpacer size="s" />
                  <EuiButtonEmpty size="xs" onClick={() => props.onSortChange(null)}>
                    {i18n.CLEAR_SORT(sortLabel ?? '')}
                  </EuiButtonEmpty>
                </>
              )}
            </div>
          </EuiPopover>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" css={{ padding: `0 ${euiTheme.size.s}` }} data-test-subj="detonateToolbarCount">
            <strong>{i18n.DETONATIONS_COUNT(props.count)}</strong>
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false} css={{ borderLeft: `1px solid ${euiTheme.colors.lightShade}`, height: 16 }} />
        <EuiFlexItem grow={false}>
          <FieldsPopover
            label={i18n.TOOLBAR_FIELDS}
            icon="fields"
            fields={props.fields}
            visibleIds={props.visibleIds}
            onChange={props.onVisibleIdsChange}
            searchable
            testId="detonateToolbarFields"
          />
        </EuiFlexItem>

        <EuiFlexItem />

        <EuiFlexItem grow={false}>
          <IconOnlyButton
            icon="inspect"
            label={i18n.TOOLBAR_INSPECT}
            onClick={() => setIsInspectOpen(true)}
            testId="detonateToolbarInspect"
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued" css={{ padding: `0 ${euiTheme.size.s}` }} data-test-subj="detonateToolbarUpdated">
            {formatUpdated(props.lastUpdated, props.now)}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiPopover
            isOpen={openPopover === 'group'}
            closePopover={() => setOpenPopover(null)}
            anchorPosition="upRight"
            panelPaddingSize="none"
            button={
              <EuiLink onClick={() => toggle('group')} data-test-subj="detonateToolbarGroup">
                <span css={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  {i18n.GROUP_BY(groupLabel)}
                  <ChevronSvg direction="down" />
                </span>
              </EuiLink>
            }
          >
            <GroupByMenu groupBy={props.groupBy} onChange={props.onGroupByChange} />
          </EuiPopover>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <IconOnlyButton
            icon="export"
            label={i18n.TOOLBAR_EXPORT}
            onClick={props.onExport}
            testId="detonateToolbarExport"
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiPopover
            isOpen={openPopover === 'shortcuts'}
            closePopover={() => setOpenPopover(null)}
            anchorPosition="downRight"
            panelPaddingSize="m"
            button={
              <IconOnlyButton
                icon="keyboard"
                label={i18n.TOOLBAR_SHORTCUTS}
                onClick={() => toggle('shortcuts')}
                testId="detonateToolbarShortcuts"
              />
            }
          >
            <div css={{ minWidth: 220 }}>
              <EuiText size="s">
                <strong>{i18n.TOOLBAR_SHORTCUTS}</strong>
              </EuiText>
              <EuiSpacer size="s" />
              {SHORTCUTS.map(([key, description]) => (
                <EuiFlexGroup key={key} gutterSize="s" alignItems="center" responsive={false}>
                  <EuiFlexItem grow={false} css={{ minWidth: 36 }}>
                    <EuiBadge color="hollow">{key}</EuiBadge>
                  </EuiFlexItem>
                  <EuiFlexItem>
                    <EuiText size="xs">{description}</EuiText>
                  </EuiFlexItem>
                </EuiFlexGroup>
              ))}
            </div>
          </EuiPopover>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiPopover
            isOpen={openPopover === 'display'}
            closePopover={() => setOpenPopover(null)}
            anchorPosition="downRight"
            panelPaddingSize="m"
            button={
              <IconOnlyButton
                icon="settings"
                label={i18n.TOOLBAR_DISPLAY}
                onClick={() => toggle('display')}
                testId="detonateToolbarDisplay"
              />
            }
          >
            <div css={{ minWidth: 220 }}>
              <EuiText size="s">
                <strong>{i18n.ROW_HEIGHT}</strong>
              </EuiText>
              <EuiSpacer size="s" />
              <EuiButtonGroup
                isFullWidth
                buttonSize="compressed"
                legend={i18n.ROW_HEIGHT}
                options={[
                  { id: 'normal', label: i18n.DENSITY_NORMAL },
                  { id: 'compact', label: i18n.DENSITY_COMPACT },
                ]}
                idSelected={props.density}
                onChange={(id) => props.onDensityChange(id as Density)}
              />
            </div>
          </EuiPopover>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <IconOnlyButton
            icon={props.isFullScreen ? 'exitFullscreen' : 'fullscreen'}
            label={props.isFullScreen ? i18n.TOOLBAR_EXIT_FULL_SCREEN : i18n.TOOLBAR_FULL_SCREEN}
            onClick={props.onToggleFullScreen}
            testId="detonateToolbarFullScreen"
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      {isInspectOpen && (
        <EuiModal onClose={() => setIsInspectOpen(false)} data-test-subj="detonateInspectModal">
          <EuiModalHeader>
            <EuiModalHeaderTitle>{i18n.TOOLBAR_INSPECT}</EuiModalHeaderTitle>
          </EuiModalHeader>
          <EuiModalBody>
            <EuiCodeBlock language="json" isCopyable paddingSize="m" fontSize="s">
              {JSON.stringify(props.inspectContent, null, 2)}
            </EuiCodeBlock>
          </EuiModalBody>
        </EuiModal>
      )}
    </>
  );
});

DetonateTableToolbar.displayName = 'DetonateTableToolbar';
