/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DEFAULT_CLICK_TYPE,
  DEFAULT_GROUP_BY,
  type ClickMapResponse,
  type ClickMapSnapshot,
  type ClickType,
} from '../../../common/click_map';
import { attributeField } from '../../../common/otel_data';
import { pickerEnvironments } from '../../lib/otel/environments';
import type { ApplicationSearch } from '../application_tab_route';
import {
  CLICK_MAP_ATTRIBUTES_SPAN_NAME,
  CLICK_MAP_DEVICES_SPAN_NAME,
  CLICK_MAP_FRAMES_SPAN_NAME,
  CLICK_MAP_PAGES_SPAN_NAME,
  CLICK_MAP_SPAN_NAME,
} from './constants';
import { eventsBySession, findPageSnapshot } from './find_page_snapshot';
import {
  clickMapSearch,
  devicesSearch,
  elementAttributesSearch,
  pagesSearch,
  replayFramesSearch,
} from './search_requests';
import { toAttributeNames, toBins, toDevices, toElements, toPages } from './to_click_map';

const ELEMENT_ATTRIBUTES_FIELD = attributeField('browser.element.attributes');

/**
 * The click map of one page of an EDOT Browser application: the page asked for, or the most clicked
 * one, with its clicks per cell, its most clicked elements and the recorded frame of the page to
 * draw them over. Only the clicks of the device class of that frame are mapped, so a phone's
 * layout and a desktop's are never mixed.
 */
export const getClickMap = async ({
  esClient,
  pagePath,
  clickType = DEFAULT_CLICK_TYPE,
  groupBy = DEFAULT_GROUP_BY,
  ...searchParams
}: ApplicationSearch & {
  pagePath?: string;
  clickType?: ClickType;
  groupBy?: string;
}): Promise<ClickMapResponse> => {
  const { aggregations: overview } = await esClient.search(
    CLICK_MAP_PAGES_SPAN_NAME,
    pagesSearch(searchParams)
  );
  const pages = toPages(overview?.inEnvironment.pages.buckets ?? []);
  const environments = pickerEnvironments(overview);
  const selected = pagePath ?? pages[0]?.path ?? null;
  const base = {
    serviceName: searchParams.serviceName,
    pages,
    environments,
    clickType,
    groupBy,
  };

  if (selected === null) {
    return {
      ...base,
      pagePath: null,
      groupByAttributes: [],
      totalClicks: 0,
      totalUsers: 0,
      totalSessions: 0,
      bins: [],
      elements: [],
      snapshot: null,
      device: null,
    };
  }

  const { aggregations: deviceAggregations } = await esClient.search(
    CLICK_MAP_DEVICES_SPAN_NAME,
    devicesSearch({ ...searchParams, pagePath: selected })
  );
  // The device class with the most clicks first: the map shows where most users click.
  const devices = toDevices(deviceAggregations?.devices.buckets ?? []);

  let snapshot: ClickMapSnapshot | null = null;
  let mobile = devices[0]?.mobile ?? false;
  for (const device of devices) {
    if (device.sessionIds.length === 0) {
      continue;
    }
    const { hits } = (
      await esClient.search(CLICK_MAP_FRAMES_SPAN_NAME, replayFramesSearch(device.sessionIds))
    ).hits;
    snapshot = findPageSnapshot(eventsBySession(hits), device.sessionIds, selected);
    if (snapshot) {
      mobile = device.mobile;
      break;
    }
  }

  const [{ aggregations }, attributeSample] = await Promise.all([
    esClient.search(
      CLICK_MAP_SPAN_NAME,
      clickMapSearch({
        ...searchParams,
        pagePath: selected,
        mobile,
        snapshotWidth: snapshot?.viewport.width,
        clickType,
        groupBy,
      })
    ),
    esClient.search(
      CLICK_MAP_ATTRIBUTES_SPAN_NAME,
      elementAttributesSearch({ ...searchParams, pagePath: selected })
    ),
  ]);

  return {
    ...base,
    pagePath: selected,
    groupByAttributes: toAttributeNames(
      attributeSample.hits.hits.map((hit) => hit.fields?.[ELEMENT_ATTRIBUTES_FIELD]?.[0])
    ),
    totalClicks: aggregations?.clicks.doc_count ?? 0,
    totalUsers: aggregations?.users.value ?? 0,
    totalSessions: aggregations?.sessions.value ?? 0,
    bins: toBins(aggregations?.clicks.cells.buckets ?? []),
    elements: toElements(aggregations?.elements.buckets ?? []),
    snapshot,
    device: devices.length === 0 ? null : mobile ? 'mobile' : 'desktop',
  };
};
