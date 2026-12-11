/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CLICK_TYPES, type ClickType } from '../../../common/click_map';
import { clickMapSearch, groupByField } from './search_requests';

const search = (clickType: ClickType, groupBy = 'css_selector') =>
  clickMapSearch({
    serviceName: 'checkout-web',
    start: 0,
    end: 1,
    pagePath: '/checkout/payment',
    mobile: false,
    clickType,
    groupBy,
  });

const EVENT_NAMES: Record<ClickType, string> = {
  all: 'browser.user_action.click',
  dead: 'elastic.frustration.dead_click',
  error: 'elastic.frustration.error_click',
  rage: 'elastic.frustration.rage_click',
};

describe('groupByField', () => {
  it('maps each group by to the field it reads', () => {
    expect(groupByField('css_selector')).toBe('attributes.browser.css_selector');
    expect(groupByField('tag_name')).toBe('attributes.browser.tag_name');
    expect(groupByField('attribute:action')).toBe('attributes.browser.element.attributes.action');
  });
});

describe('clickMapSearch', () => {
  it.each(CLICK_TYPES)('reads only the %s events', (clickType) => {
    const query = JSON.stringify(search(clickType).query);
    CLICK_TYPES.forEach((other) => {
      if (other === clickType) {
        expect(query).toContain(`"${EVENT_NAMES[other]}"`);
      } else {
        expect(query).not.toContain(`"${EVENT_NAMES[other]}"`);
      }
    });
  });

  it('counts distinct users and sessions per group and overall', () => {
    const { aggs } = search('rage', 'attribute:action');
    expect(aggs.elements.terms.field).toBe('attributes.browser.element.attributes.action');
    expect(aggs.elements.aggs.users.cardinality.field).toBe('attributes.user.id');
    expect(aggs.elements.aggs.sessions.cardinality.field).toBe('attributes.session.id');
    expect(aggs.users.cardinality.field).toBe('attributes.user.id');
    expect(aggs.sessions.cardinality.field).toBe('attributes.session.id');
  });
});
