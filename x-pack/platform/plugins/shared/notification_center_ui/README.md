# Notification Center UI

Browser plugin that mounts the Notification Center bell on the project navigation header.

The bell is registered with `chrome.controls.notifications`, the header slot to the left of the AI actions. It is shown only when all of the following are true:

- Chrome style is `project` (classic navigation is excluded)
- `notificationCenter.uiEnabled` is on
- The active solution matches `notificationCenter.rolloutSegment` (`search` maps to the Search navigation id `es`)
- The space grants the Notification Center `show` privilege

Opening the bell lists recent notifications. Mark as read and clear all write the caller's read state through `core.userStorage`. Choosing a notification follows its locator when one is set (for example `SEARCH_INFERENCE_ENDPOINTS`), and otherwise follows its internal path.

The list and unread-status data still come from the `notificationCenter` server plugin.

The bell's settings action opens User settings (`/security/account`). When the UI flag is on and the space grants `show`, that page includes Notification settings: one switch for each registered namespace. A switch that is on delivers that namespace. Turning it off stores the namespace in `core.userStorage` (`notificationCenter:disabledNamespaces`), and the list and unread count leave it out. Disable all turns every namespace off.
