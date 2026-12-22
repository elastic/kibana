/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** Action descriptions, read by agents when they choose a tool. */
export const ACTION_DESCRIPTIONS = {
  testConnectivity:
    'Check that the FortiGate is reachable and that its REST API token works, with one small read of the firewall address table. Returns the unit version, build, serial and the virtual domain the call ran in. Sends exactly one request and never retries.',

  listVdoms:
    'List the virtual domains of the unit, so you can pick a valid vdom value for the other actions. Returns one entry per domain with its name; a single-domain unit answers with one entry named root.',

  listFirewallAddresses:
    'List firewall address objects, or read one by name. Use it to check whether a block already exists, to read an object value, or to confirm a change. Returns the objects with their type, subnet, fqdn and comment, plus paging fields.',

  listAddressGroups:
    'List address groups with their members, or read one group by name. Use it to see which addresses a blocklist group holds and to confirm that a block or unblock landed. A group with no members is normal.',

  listFirewallPolicies:
    'List firewall policies in evaluation order, or read one by id. Returns id, name, action, status, interfaces, source and destination addresses, service and schedule. The order of the ids is the order the unit evaluates them in.',

  listBannedIps:
    'List the quarantine ban entries of a virtual domain, as an audit view after a ban or an unban. Entries are returned exactly as the unit reports them, with every field kept, because FortiOS does not document their field names. Returns at most count entries (default 100) from start, the total matchedCount, limitReached when entries were left out, and nextStart when more entries remain.',

  listUrlFilterEntries:
    'List web filter URL filter tables with their entries, or read one table with urlFilterId, the same input name blockUrl uses. Use it to find the table id that blockUrl needs and to confirm that a URL block landed.',

  blockIp:
    'Block an IPv4 address durably. Creates a firewall address object named kbn-block-<ip> if it is not there yet, adds it to the blocklist address group you name, and reads the group back to confirm. Calling it again for an address that is already a member changes nothing and reports it as already blocked. The group and the deny policy that uses it must already exist. For an immediate, memory-only quarantine with no group or policy, use banIp.',

  blockDomain:
    'Block a domain durably. Creates a domain address object named kbn-block-<domain> if it is not there yet, adds it to the blocklist address group you name, and reads the group back to confirm. Traffic is blocked for the addresses the unit resolves the name to. The group and the deny policy that uses it must already exist.',

  unblockIp:
    'Reverse a block: remove the address from the blocklist group you name, read the group back to confirm, and then delete the address object when its name starts with kbn-block- and nothing else references it. An address that is not a member is reported as nothing to remove, and the action still succeeds. If the address object of that member no longer holds that address, the action fails and changes nothing. Check which group member enforces the block you meant, and leave the mismatched member in place unless what it now blocks should also be unblocked. To clear a quarantine ban made with banIp, use unbanIp.',

  unblockDomain:
    'Reverse a domain block: remove the domain address object kbn-block-<domain> from the blocklist group you name, read the group back to confirm, and then delete the address object when its name starts with kbn-block- and nothing else references it. A domain that is not a member is reported as nothing to remove, and the action still succeeds. If the address object of that member no longer holds that domain, the action fails and changes nothing. Check which group member enforces the block you meant, and leave the mismatched member in place unless what it now blocks should also be unblocked.',

  updateFirewallAddressGroup:
    'Add or remove members of an address group one at a time, for cases the block and unblock actions do not cover. Each name is added or removed with its own request, so a change never overwrites another change, and the group is read back at the end. Returns which names were added, which were already present, which were removed and which were notFound because they were not members. A call that only removes names fails, naming them, when none of them is a member.',

  createFirewallAddress:
    'Create a firewall address object: a subnet (ipmask), an address range (iprange), a domain name (fqdn) or a country (geography). Fill in exactly the value for the chosen type. An object with that name already existing is reported as a duplicate and nothing is overwritten. The type cannot be changed afterwards. Returns the object name with created true, or alreadyExists true when an object with that name was already there.',

  deleteFirewallAddress:
    'Delete a firewall address object by name. FortiOS keeps the object while an address group or a policy still references it; that is reported with the reason so you can remove the reference first. A name that does not exist is reported as not found. If a group still references it, remove it from the group first with updateFirewallAddressGroup.',

  blockUrl:
    'Add a block entry for a URL to a web filter URL filter table. Give the table id, or the name of a web filter profile and the table bound to it is used. The connector never creates a table and never changes a profile: when the profile has no table bound to it the action fails and says what the administrator has to create. Returns the table id (urlFilterId), the entry id, alreadyBlocked and verified.',

  banIp:
    'Quarantine addresses immediately, with no address object, group or policy needed. Optionally give an expiry in seconds; 0 or no value means the ban lasts until it is cleared. Quarantine bans live in the unit memory and are lost on a reboot or upgrade unless banned-ip-persistency is enabled; blockIp writes configuration and survives a restart. Returns the addresses banned, the expiry and a note that the ban lasts only until reboot.',

  unbanIp:
    'Clear the quarantine ban of the addresses you name. The request always carries an explicit list, so the whole ban list can never be cleared. FortiOS reports no per-address outcome, so the action returns the addresses it sent and the unit answer unchanged; clearing an address that is not banned succeeds, because a ban may also have expired on its own. Read the remaining bans back with listBannedIps. To reverse a blockIp address-group block, use unblockIp.',

  createFirewallPolicy:
    'Create a firewall policy. The action defaults to deny, so a policy made without an explicit action blocks rather than permits. The new policy is placed at the end of the evaluation order, so an existing permit policy above it still wins until the policy is moved.',

  updateFirewallPolicy:
    'Change an existing policy by id, for example to attach a blocklist address group to its source addresses or to switch the policy off. Only the fields you send are changed, and a list field you send replaces the whole list on the policy.',

  moveFirewallPolicy:
    'Move a policy before or after another policy. Order decides which rule wins: the first policy that matches traffic is applied, so a deny policy only takes effect above the permit policy it should override. Returns the evaluation order before and after the move.',

  deleteFirewallPolicy:
    'Delete a firewall policy by id. The policy leaves the evaluation order at once, so traffic it used to match is handled by whichever policy matches next.',
} as const;
