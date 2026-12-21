# MediaFavorites

A BetterDiscord plugin (v1.5.0) by **redast**

Removes Discord's GIF favorites limit, automatically saves favorited media to disk, and adds a tabbed favorites panel with search, sorting, context menu and a full backup & restore system.

## Installation

1. Requires the Windows Discord desktop app and [BetterDiscord](https://betterdiscord.app).
2. Download `MediaFavorites.plugin.js` and copy it to:
   `%AppData%\BetterDiscord\plugins`
3. Open Discord -> BetterDiscord Settings -> Plugins -> enable **MediaFavorites**.
4. Press `Ctrl+R` to reload Discord.

## Features

- **Unlimited GIF favorites**: Discord's GIF favorites limit is removed and your native Discord GIF favorites are synced automatically.
- **Automatic saving**: Favorited GIFs, videos, images and sounds are saved under `Documents\Favorites` (`Gifs`, `Videos`, `Images`, `Sounds`, `Other`). A configurable size limit protects against huge auto-saves.
- **Tabbed favorites panel**: GIFs / Videos / Images / Sounds / Other tabs, search, 7 sort modes (newest, oldest, name A-Z/Z-A, largest, smallest, by type).
- **Composer star button**: Opens the favorites popup from the chat input. Click a card to send it to chat (it is sent as a reply when you are replying to a message); right-click for the context menu (send, copy link, copy file name, rename, download/re-download, open file, show in folder, remove).
- **GIFs sent as real GIFs**: Favorite GIFs are sent the same way Discord's own GIF picker sends them (provider page URL), instead of a bare `.mp4` link; Hover over video previews to play them inline.
- **Backup & restore**: Settings -> *Backup & Restore* exports all settings and the complete favorites list (custom names, order, tabs; media files excluded) to a single JSON file: `Documents\Favorites\MediaFavorites-Backup.json`. The backup is refreshed automatically (debounced) on every change. If the plugin or its config is deleted, the next startup restores the favorites automatically: files already on disk are reused, missing ones are downloaded again. Backups can also be restored from the favorites folder or from any `.json` file.
- **Account-safe sync**: Switching Discord accounts does not corrupt the favorites library; native GIF sync is locked to the account that owns the synced favorites and keeps ordering based on Discord's own favorite order.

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
