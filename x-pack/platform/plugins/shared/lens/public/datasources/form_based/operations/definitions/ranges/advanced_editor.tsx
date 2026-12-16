/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState, useCallback } from 'react';
import { i18n } from '@kbn/i18n';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiIcon,
  EuiFieldNumber,
  EuiLink,
  EuiText,
  EuiPopover,
  EuiToolTip,
  htmlIdGenerator,
  keys,
  useEuiTheme,
  EuiFormPrepend,
  EuiFormAppend,
} from '@elastic/eui';
import type { IFieldFormat } from '@kbn/field-formats-plugin/common';
import {
  DragDropBuckets,
  DraggableBucketContainer,
  NewBucketButton,
} from '@kbn/visualization-ui-components';
import { css } from '@emotion/react';
import type { RangeTypeLens } from '@kbn/lens-common';
import { useDebounceWithOptions } from '../../../../../shared_components/helpers';
import { isValidRange } from './ranges';
import { FROM_PLACEHOLDER, TO_PLACEHOLDER, TYPING_DEBOUNCE_TIME } from './constants';
import { LabelInput } from '../shared_components/label_input';
import { isValidNumber } from '../helpers';
import { draggablePopoverButtonStyles } from '../styles';

const generateId = htmlIdGenerator();

type LocalRangeType = RangeTypeLens & { id: string };

const getBetterLabel = (range: RangeTypeLens, formatter: IFieldFormat) =>
  range.label ||
  formatter.convertToText({
    gte: isValidNumber(range.from) ? range.from : -Infinity,
    lt: isValidNumber(range.to) ? range.to : Infinity,
  });

const RangePopover = ({
  range,
  setRange,
  button,
  triggerClose,
  isOpen,
}: {
  range: LocalRangeType;
  setRange: (newRange: LocalRangeType) => void;
  button: React.ReactChild;
  triggerClose: () => void;
  isOpen: boolean;
}) => {
  const [tempRange, setTempRange] = useState(range);
  const labelRef = React.useRef<HTMLInputElement>();
  const toRef = React.useRef<HTMLInputElement>();

  const saveRangeAndReset = (newRange: LocalRangeType, resetRange = false) => {
    if (resetRange) {
      // reset the temporary range for later use
      setTempRange(range);
    }
    // send the range back to the main state
    setRange(newRange);
  };
  const { from, to, label } = tempRange;

  const lteAppendLabel = i18n.translate('xpack.lens.indexPattern.ranges.lessThanOrEqualAppend', {
    defaultMessage: '\u2264',
  });
  const lteTooltipContent = i18n.translate(
    'xpack.lens.indexPattern.ranges.lessThanOrEqualTooltip',
    {
      defaultMessage: 'Less than or equal to',
    }
  );
  const ltPrependLabel = i18n.translate('xpack.lens.indexPattern.ranges.lessThanPrepend', {
    defaultMessage: '\u003c',
  });
  const ltTooltipContent = i18n.translate('xpack.lens.indexPattern.ranges.lessThanTooltip', {
    defaultMessage: 'Less than',
  });

  return (
    <EuiPopover
      aria-label={i18n.translate('xpack.lens.indexPattern.ranges.popoverAriaLabel', {
        defaultMessage: 'Range editor',
      })}
      display="block"
      ownFocus
      isOpen={isOpen}
      closePopover={() => triggerClose()}
      button={button}
      data-test-subj="indexPattern-ranges-popover"
    >
      <EuiFormRow>
        <EuiFlexGroup gutterSize="s" responsive={false} alignItems="center">
          <EuiFlexItem>
            <EuiFieldNumber
              css={css`
                width: 14ch; // Roughly 10 characters plus extra for the padding
              `}
              value={isValidNumber(from) ? Number(from) : ''}
              onChange={({ target }) => {
                const newRange = {
                  ...tempRange,
                  from: target.value !== '' ? Number(target.value) : -Infinity,
                };
                setTempRange(newRange);
                saveRangeAndReset(newRange);
              }}
              append={
                <EuiToolTip content={lteTooltipContent}>
                  <EuiFormAppend label={lteAppendLabel} tabIndex={0} />
                </EuiToolTip>
              }
              onKeyDown={({ key }: React.KeyboardEvent<HTMLInputElement>) => {
                if (keys.ENTER === key && toRef.current) {
                  toRef.current.focus();
                }
              }}
              compressed
              placeholder={FROM_PLACEHOLDER}
              isInvalid={!isValidRange(tempRange)}
              step={1}
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiIcon type="sortRight" color="subdued" aria-hidden={true} />
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiFieldNumber
              css={css`
                width: 14ch; // Roughly 10 characters plus extra for the padding
              `}
              value={isValidNumber(to) ? Number(to) : ''}
              inputRef={(node) => {
                if (toRef && node) {
                  toRef.current = node;
                }
              }}
              onChange={({ target }) => {
                const newRange = {
                  ...tempRange,
                  to: target.value !== '' ? Number(target.value) : Infinity,
                };
                setTempRange(newRange);
                saveRangeAndReset(newRange);
              }}
              prepend={
                <EuiToolTip content={ltTooltipContent}>
                  <EuiFormPrepend label={ltPrependLabel} tabIndex={0} />
                </EuiToolTip>
              }
              compressed
              placeholder={TO_PLACEHOLDER}
              isInvalid={!isValidRange(tempRange)}
              onKeyDown={({ key }: React.KeyboardEvent<HTMLInputElement>) => {
                if (keys.ENTER === key && labelRef.current) {
                  labelRef.current.focus();
                }
              }}
              step={1}
            />
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFormRow>
      <EuiFormRow>
        <LabelInput
          inputRef={labelRef}
          value={label || ''}
          onChange={(newLabel) => {
            const newRange = {
              ...tempRange,
              label: newLabel,
            };
            setTempRange(newRange);
            saveRangeAndReset(newRange);
          }}
          placeholder={i18n.translate(
            'xpack.lens.indexPattern.ranges.customRangeLabelPlaceholder',
            { defaultMessage: 'Custom label' }
          )}
          onSubmit={() => {
            triggerClose();
          }}
          compressed
          dataTestSubj="indexPattern-ranges-label"
        />
      </EuiFormRow>
    </EuiPopover>
  );
};

export const AdvancedRangeEditor = ({
  ranges,
  setRanges,
  onToggleEditor,
  formatter,
}: {
  ranges: RangeTypeLens[];
  setRanges: (newRanges: RangeTypeLens[]) => void;
  onToggleEditor: () => void;
  formatter: IFieldFormat;
}) => {
  const euiThemeContext = useEuiTheme();
  const [activeRangeId, setActiveRangeId] = useState('');
  // use a local state to store ids with range objects
  const [localRanges, setLocalRanges] = useState<LocalRangeType[]>(() =>
    ranges.map((range) => ({ ...range, id: generateId() }))
  );

  // Update locally all the time, but bounce the parents prop function to avoid too many requests
  // Avoid to trigger on first render
  useDebounceWithOptions(
    () => {
      setRanges(localRanges.map(({ id, ...rest }) => ({ ...rest })));
    },
    { skipFirstRender: true },
    TYPING_DEBOUNCE_TIME,
    [localRanges]
  );

  const addNewRange = useCallback(() => {
    const newRangeId = generateId();

    setLocalRanges([
      ...localRanges,
      {
        id: newRangeId,
        from: localRanges[localRanges.length - 1].to,
        to: Number.POSITIVE_INFINITY,
        label: '',
      },
    ]);

    setActiveRangeId(newRangeId);
  }, [localRanges]);

  const changeActiveRange = (rangeId: string) => {
    let newActiveRangeId = rangeId;
    if (activeRangeId === rangeId) {
      newActiveRangeId = ''; // toggle off
    }
    setActiveRangeId(newActiveRangeId);
  };

  return (
    <EuiFormRow
      fullWidth
      label={i18n.translate('xpack.lens.indexPattern.ranges.customRanges', {
        defaultMessage: 'Ranges',
      })}
      labelAppend={
        <EuiText size="xs">
          <EuiLink color="danger" onClick={onToggleEditor}>
            <EuiIcon size="s" type="cross" color="danger" aria-hidden={true} />{' '}
            {i18n.translate('xpack.lens.indexPattern.ranges.customRangesRemoval', {
              defaultMessage: 'Remove custom ranges',
            })}
          </EuiLink>
        </EuiText>
      }
    >
      <>
        <DragDropBuckets
          onDragEnd={setLocalRanges}
          droppableId="RANGES_DROPPABLE_AREA"
          items={localRanges}
        >
          {localRanges.map((range, idx, arrayRef) => (
            <DraggableBucketContainer
              key={range.id}
              idx={idx}
              id={range.id}
              isInvalid={!isValidRange(range)}
              invalidMessage={i18n.translate('xpack.lens.indexPattern.range.isInvalid', {
                defaultMessage: 'This range is invalid',
              })}
              onRemoveClick={() => {
                const newRanges = arrayRef.filter((_, i) => i !== idx);
                setLocalRanges(newRanges);
              }}
              removeTitle={i18n.translate('xpack.lens.indexPattern.ranges.deleteRange', {
                defaultMessage: 'Delete range',
              })}
              isNotRemovable={arrayRef.length === 1}
              isNotDraggable={arrayRef.length < 2}
            >
              <RangePopover
                range={range}
                isOpen={range.id === activeRangeId}
                triggerClose={() => changeActiveRange('')}
                setRange={(newRange: LocalRangeType) => {
                  const newRanges = [...arrayRef];
                  if (newRange.id === newRanges[idx].id) {
                    newRanges[idx] = newRange;
                  } else {
                    newRanges.push(newRange);
                  }
                  setLocalRanges(newRanges);
                }}
                button={
                  <EuiLink
                    color="text"
                    onClick={() => changeActiveRange(range.id)}
                    data-test-subj="dataView-ranges-popover-trigger"
                    css={draggablePopoverButtonStyles(euiThemeContext)}
                  >
                    <EuiText
                      size="s"
                      textAlign="left"
                      color={isValidRange(range) ? 'default' : 'danger'}
                    >
                      {getBetterLabel(range, formatter)}
                    </EuiText>
                  </EuiLink>
                }
              />
            </DraggableBucketContainer>
          ))}
        </DragDropBuckets>
        <NewBucketButton
          onClick={addNewRange}
          label={i18n.translate('xpack.lens.indexPattern.ranges.addRange', {
            defaultMessage: 'Add range',
          })}
        />
      </>
    </EuiFormRow>
  );
};
