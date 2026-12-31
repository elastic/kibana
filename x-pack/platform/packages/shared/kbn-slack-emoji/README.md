# @kbn/slack-emoji

Replaces Slack emoji shortcodes, such as `:large_orange_circle:`, with their emoji. Slack sends emoji
in message text as shortcodes, so text taken from Slack shows them raw unless they are converted.

```ts
import { loadSlackEmoji, replaceSlackEmoji } from '@kbn/slack-emoji';

const table = await loadSlackEmoji();
replaceSlackEmoji(':large_orange_circle: Kibana ECH migration failed', table); // '🟠 Kibana ECH migration failed'
```

- `loadSlackEmoji` imports the table on demand, so a browser bundle only downloads it when it is
  needed. Use `hasSlackShortcode` to decide whether to load it.
- Names the table does not have, such as custom workspace emoji, are dropped: their images are not
  available here, and they are never shown as raw `:shortcode:` text.

## Keeping the table current

`src/slack_emoji.json` is generated from [iamcal/emoji-data](https://github.com/iamcal/emoji-data),
the dataset Slack's shortcode names come from, at the release pinned in `src/emoji_data_version.ts`.
It is downloaded by the commit the release's tag points to, which cannot be moved the way a tag can.

1. Renovate opens a pull request that bumps the pinned release and its commit.
2. The `slack_emoji_table.sh` CI quick check regenerates the table and commits it to that pull
   request.
3. The owners review the new emoji and merge.

To regenerate it yourself, run:

```sh
node x-pack/platform/packages/shared/kbn-slack-emoji/scripts/generate_slack_emoji.js
```
