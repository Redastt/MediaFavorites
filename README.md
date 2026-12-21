# MediaFavorites

A BetterDiscord plugin (v1.5.7) by **redast**

Syncs Discord's GIF favorites into an unlimited tabbed favorites panel, automatically saves favorited media to disk, and adds a one-click star button on chat media that favorites GIFs in **both** the plugin and Discord itself.

## Installation

1. Requires the Windows Discord desktop app and [BetterDiscord](https://betterdiscord.app).
2. Download `MediaFavorites.plugin.js` and copy it to:
   `%AppData%\BetterDiscord\plugins`
3. Open Discord -> BetterDiscord Settings -> Plugins -> enable **MediaFavorites**.
4. Press `Ctrl+R` to reload Discord.

## Features

- **Unlimited favorites panel**: Discord's native GIF favorites are synced into the plugin library (the library has no count limit; Discord's own size limit for native favorites is left untouched so adding/removing native favorites stays reliable).
- **Two-way GIF favoriting**: inside chat messages Discord's own GIF favorite button is hidden and replaced by our star. Hovering media reveals the star; clicking it favorites the GIF in **both** the plugin library and Discord's own GIF favorites (favoriting also stores media dimensions). Clicking again removes it from both.
- **Hover-only star**: the star appears only when the cursor is over (or near) the media - including after scrolling, where a lightweight hover watchdog keeps it reliable. Reliable on GIF embeds, videos (including `<source>` based ones), images and attachments.
- **Chat-only by default**: settings toggle **Favorite button outside chat**. Off: the star only appears on media inside chat messages. On: it also appears on profiles, banners, game icons and other non-chat media.
- **Automatic saving**: favorited GIFs, videos, images and sounds are saved under `Documents\Favorites` (`Gifs`, `Videos`, `Images`, `Sounds`, `Other`); configurable size limit.
- **Tabbed panel**: GIFs / Videos / Images / Sounds / Other tabs, search, 7 sort modes (newest, oldest, name A-Z/Z-A, largest, smallest, by type), context menu (send to chat, copy link, copy file name, rename, download/re-download, open file, show in folder, remove).
- **Sending**: click a card to send it to chat (sent as a reply when you are replying to a message). GIFs are sent the same way Discord's own GIF picker sends them (provider page URL), never as a bare `.mp4` link.
- **Backup & restore**: *Backup & Restore* in settings exports all settings and the complete favorites list (custom names, order, tabs; media files excluded) to a single JSON: `Documents\Favorites\MediaFavorites-Backup.json`. The backup is refreshed automatically. If the plugin or its config is deleted, the next startup restores the favorites automatically: files already on disk are reused, missing ones are downloaded again. Backups can also be restored from the favorites folder or from any `.json` file.
- **Account-safe sync**: switching Discord accounts does not corrupt the favorites library; native GIF sync is locked to the account that owns the synced favorites and ordering follows Discord's own favorite order.

## Data locations

| What | Where |
| --- | --- |
| Saved media | `Documents\Favorites\{Gifs,Videos,Images,Sounds,Other}` |
| Automatic backup | `Documents\Favorites\MediaFavorites-Backup.json` |
| Plugin settings | `%AppData%\BetterDiscord\plugins\MediaFavorites.config.json` |

## Notes

- This is not an official Discord or BetterDiscord plugin; use it at your own risk.
- Some antivirus products (e.g. Windows Defender `Trojan:Script/Wacatac.H!ml`) may heuristically flag BetterDiscord plugins because they combine file writes, network access and code injection into Discord. Only download the file from a source you trust.
- Discord UI updates may temporarily affect some features (especially the panel embedded in the GIF picker); the composer star button, the favorites panel and the manager window are less affected.
