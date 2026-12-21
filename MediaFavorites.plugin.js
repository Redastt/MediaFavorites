/**
 * @name MediaFavorites
 * @author redast
 * @description Automatically saves favorited GIFs and other media to disk, syncs Discord GIF favorites into an unlimited tabbed favorites panel (with the star button also adding to Discord's own GIF favorites), and includes backup & restore.
 * @version 1.5.7
 */

const { React, ReactDOM, Webpack, UI, ContextMenu, Net } = BdApi;

const h = React.createElement;

const PLUGIN_ID = "MediaFavorites";

const BACKUP_FILE_NAME = "MediaFavorites-Backup.json";

const TAB_ORDER = ["gifs", "videos", "images", "sounds", "other"];

const TAB_LABELS = { gifs: "GIFs", videos: "Videos", images: "Images", sounds: "Sounds", other: "Other" };

const FOLDERS = { gifs: "Gifs", videos: "Videos", images: "Images", sounds: "Sounds", other: "Other" };

const STAR_PATH = "M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21 12 17.27Z";

const RISKY_EXTENSIONS = new Set([
  ".exe", ".msi", ".msp", ".com", ".bat", ".cmd", ".scr", ".pif", ".cpl", ".hta",
  ".vbs", ".vbe", ".js", ".jse", ".wsf", ".wsh", ".ps1", ".psd1", ".psm1", ".reg",
  ".inf", ".lnk", ".url", ".scf", ".jar", ".dll", ".sys", ".drv", ".ocx", ".msc",
  ".apk", ".ipa", ".dmg", ".iso", ".img", ".vhd", ".vhdx", ".zip", ".rar", ".7z",
  ".tar", ".gz", ".bz2", ".xz", ".tgz", ".cab", ".arj", ".lzh", ".zst", ".ace"
]);

const VIDEO_EXTENSIONS = new Set([".mp4", ".webm", ".mov", ".mkv", ".avi", ".m4v", ".mpg", ".mpeg", ".ts"]);

const AUDIO_EXTENSIONS = new Set([".mp3", ".ogg", ".wav", ".flac", ".m4a", ".opus", ".aac", ".wma", ".oga", ".aiff"]);

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".avif", ".bmp", ".tiff", ".tif", ".svg", ".jfif"]);

// GIF providers (Tenor, Klipy, Giphy) serve "GIFs" as .mp4/.webm/.webp files; those are still GIFs, not videos.
const GIF_PROVIDER_HOST_RE = /(?:^|\.)(?:tenor\.com|tenor\.co|klipy\.com|giphy\.com|giphy\.media)$/;

// Providers whose ".gif" URL variant is a real animated GIF. Tenor serves mp4 bytes for every extension, so it is excluded.
const GIF_VARIANT_HOST_RE = /(?:^|\.)(?:klipy\.com|giphy\.com|giphy\.media)$/;

const CONTENT_TYPE_EXTENSIONS = {
  "image/gif": ".gif", "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/avif": ".avif",
  "video/mp4": ".mp4", "video/webm": ".webm", "video/quicktime": ".mov", "video/x-matroska": ".mkv",
  "audio/mpeg": ".mp3", "audio/ogg": ".ogg", "audio/wav": ".wav", "audio/x-wav": ".wav", "audio/flac": ".flac",
  "audio/mp4": ".m4a", "audio/webm": ".webm", "text/plain": ".txt", "application/pdf": ".pdf"
};

const RESERVED_NAMES = new Set(["CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9"]);

class MediaFavorites {
  constructor(meta) {
    this.meta = meta ?? { name: PLUGIN_ID };
    this.api = new BdApi(PLUGIN_ID);
    this.logger = this.api.Logger;
    this.settings = { favoritesRoot: "", autoDownload: true, autoDownloadFiles: false, sortBy: "newest", maxAutoSizeMB: 10, autoBackup: true, starOutsideChat: false };
    this.library = { version: 1, items: {} };
    this.listeners = new Set();
    this.downloadQueue = [];
    this.activeDownloads = new Set();
    this.queueRunning = false;
    this.progress = null;
    this.renameTarget = null;
    this.initialSyncDone = false;
    this.baselineTime = 0;
    this.syncTimer = null;
    this.scanTimer = null;
    this.maintenanceTimer = null;
    this.hoverWatchTimer = null;
    this.observer = null;
    this.starClickHandler = null;
    this.starContextHandler = null;
    this.pointerHandler = null;
    this.pointerOutHandler = null;
    this._pointer = null;
    this._hoverAssistTimer = null;
    this._hoverAssistMarked = false;
    this.dispatchHandler = null;
    this.dispatcher = null;
    this.modalEl = null;
    this.modalRoot = null;
    this.pickerHost = null;
    this.pickerRootEl = null;
    this.pickerReactRoot = null;
    this.pickerOpen = true;
    this.pickerSessionFresh = true;
    this.uiTab = "gifs";
    this.started = false;
    this.fs = null;
    this.path = null;
    this.shell = null;
    this._shellResolved = false;
    this._moduleCache = {};
    this._probeSeen = new Set();
    this._nativeVerifyDelayMs = 1500;
    this.backupTimer = null;
    this.backupDelayMs = 8000;
    this.lastBackupAt = 0;
    this._protoPatched = false;
    this._origToBinary = null;
    this._origToBinaryOwn = false;
  }


  static hashString(value) {
    let hash = 5381;
    const text = String(value ?? "");
    for (let index = 0; index < text.length; index++) hash = ((hash * 33) ^ text.charCodeAt(index)) >>> 0;
    return `${hash.toString(36)}${text.length.toString(36)}`;
  }

  static idForUrl(url) {
    return MediaFavorites.hashString(MediaFavorites.canonicalForId(url));
  }

  static normalizeUrl(raw) {
    if (!raw || typeof raw !== "string") return "";
    let value = raw.trim();
    if (!value) return "";
    if (value.startsWith("//")) value = `https:${value}`;
    let parsed;
    try { parsed = new URL(value); } catch { return value; }
    parsed.hash = "";
    const host = parsed.hostname.toLowerCase();
    if (/^images-ext-\d+\.discordapp\.net$/.test(host) && parsed.pathname.startsWith("/external/")) {
      const match = parsed.pathname.match(/\/external\/[^/]+\/(https?)\/(.+)$/);
      if (match) {
        try {
          const decoded = new URL(`${match[1]}://${match[2]}`);
          decoded.hash = "";
          return decoded.toString();
        } catch { return value; }
      }
    }
    return parsed.toString();
  }

  static canonicalForId(raw) {
    const normalized = MediaFavorites.normalizeUrl(raw);
    if (!normalized) return "";
    let parsed;
    try { parsed = new URL(normalized); } catch { return normalized; }
    const host = parsed.hostname.toLowerCase();
    if ((host === "cdn.discordapp.com" || host === "media.discordapp.net") && parsed.pathname.startsWith("/attachments/")) {
      return `https://cdn.discordapp.com${parsed.pathname}`;
    }
    return normalized;
  }

  static isDiscordAttachmentUrl(raw) {
    if (!raw || typeof raw !== "string") return false;
    let parsed;
    try { parsed = new URL(raw); } catch { return false; }
    const host = parsed.hostname.toLowerCase();
    if (host !== "cdn.discordapp.com" && host !== "media.discordapp.net") return false;
    return parsed.pathname.startsWith("/attachments/") || parsed.pathname.startsWith("/ephemeral-attachments/");
  }

  static isSignedUrlExpired(raw) {
    try {
      const parsed = new URL(raw);
      const ex = parseInt(parsed.searchParams.get("ex") || "", 16);
      if (!ex) return false;
      return ex * 1000 <= Date.now() + 60000;
    } catch { return false; }
  }

  static isAttachmentMediaUrl(raw) {
    if (!raw || typeof raw !== "string" || !/^https?:\/\//i.test(raw)) return false;
    let parsed;
    try { parsed = new URL(raw); } catch { return false; }
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname;
    const isCdn = host === "cdn.discordapp.com" || host === "media.discordapp.net" || /^images-ext-\d+\.discordapp\.net$/.test(host);
    if (!isCdn) return false;
    return path.startsWith("/attachments/") || path.startsWith("/ephemeral-attachments/") || path.startsWith("/external/");
  }

  static isGenericMediaUrl(raw) {
    if (!raw || typeof raw !== "string" || !/^https?:\/\//i.test(raw)) return false;
    let parsed;
    try { parsed = new URL(raw); } catch { return false; }
    const host = parsed.hostname.toLowerCase();
    if (/discord(app)?\.(com|net|media)$/.test(host)) return MediaFavorites.isAttachmentMediaUrl(raw);
    const ext = MediaFavorites.extOf(raw);
    if (!ext) return false;
    return ext === ".gif" || IMAGE_EXTENSIONS.has(ext) || VIDEO_EXTENSIONS.has(ext) || AUDIO_EXTENSIONS.has(ext);
  }

  static extOf(raw) {
    if (!raw || typeof raw !== "string") return "";
    try {
      const parsed = new URL(raw, "https://placeholder.local");
      const name = decodeURIComponent(parsed.pathname.split("/").filter(Boolean).pop() || "");
      const dot = name.lastIndexOf(".");
      return dot > 0 ? name.slice(dot).toLowerCase() : "";
    } catch { return ""; }
  }

  static isGifProviderUrl(raw) {
    if (!raw || typeof raw !== "string") return false;
    try {
      const host = new URL(raw).hostname.toLowerCase();
      return GIF_PROVIDER_HOST_RE.test(host);
    } catch { return false; }
  }

  static classifyKind(url) {
    const ext = MediaFavorites.extOf(url);
    if (ext === ".gif") return "gif";
    if ((VIDEO_EXTENSIONS.has(ext) || ext === ".webp") && MediaFavorites.isGifProviderUrl(url)) return "gif";
    if (VIDEO_EXTENSIONS.has(ext)) return "video";
    if (AUDIO_EXTENSIONS.has(ext)) return "audio";
    if (IMAGE_EXTENSIONS.has(ext)) return "image";
    return "file";
  }

  static isMediaFileUrl(raw) {
    const ext = MediaFavorites.extOf(raw);
    return !!ext && (ext === ".gif" || ext === ".webp" || IMAGE_EXTENSIONS.has(ext) || VIDEO_EXTENSIONS.has(ext));
  }

  static gifVariantUrl(raw) {
    if (!raw || typeof raw !== "string") return "";
    try {
      const parsed = new URL(raw);
      const host = parsed.hostname.toLowerCase();
      if (!GIF_VARIANT_HOST_RE.test(host)) return "";
      const ext = MediaFavorites.extOf(raw);
      if (!ext || ext === ".gif") return "";
      if (!VIDEO_EXTENSIONS.has(ext) && ext !== ".webp" && ext !== ".avif") return "";
      const nextPath = parsed.pathname.replace(/\.[A-Za-z0-9]{2,5}$/, ".gif");
      if (nextPath === parsed.pathname) return "";
      return `${parsed.origin}${nextPath}${parsed.search}`;
    } catch { return ""; }
  }

  // URL to put in the chat message when sending a favorite. GIFs must be sent in a form Discord renders as a GIF
  // (the provider page URL, exactly what Discord's own GIF picker sends), never as a bare .mp4 link.
  static gifSendUrl(item) {
    if (!item) return "";
    if (item.kind !== "gif") return item.url || "";
    const pageUrl = item.pageUrl || "";
    if (pageUrl && /^https?:\/\//i.test(pageUrl) && !MediaFavorites.isMediaFileUrl(pageUrl)) return pageUrl;
    const variant = MediaFavorites.gifVariantUrl(item.url);
    if (variant) return variant;
    return item.url || "";
  }

  static tabForKind(kind) {
    if (kind === "gif") return "gifs";
    if (kind === "video") return "videos";
    if (kind === "image") return "images";
    if (kind === "audio") return "sounds";
    return "other";
  }

  static folderForKind(kind) {
    return FOLDERS[MediaFavorites.tabForKind(kind)];
  }

  static isRiskyUrl(url) {
    const ext = MediaFavorites.extOf(url);
    return !!ext && RISKY_EXTENSIONS.has(ext);
  }

  static extFromContentType(contentType) {
    if (!contentType) return "";
    const base = String(contentType).split(";")[0].trim().toLowerCase();
    return CONTENT_TYPE_EXTENSIONS[base] || "";
  }


  static sanitizeFileName(rawName) {
    let name = String(rawName ?? "").replace(/[\u0000-\u001f<>:"/\\|?*]/g, "_").replace(/\s+/g, " ").trim();
    name = name.replace(/[. ]+$/g, "");
    if (!name) name = "file";
    const dot = name.lastIndexOf(".");
    const stem = dot > 0 ? name.slice(0, dot) : name;
    if (RESERVED_NAMES.has(stem.toUpperCase())) name = `_${name}`;
    if (name.length > 180) {
      const ext = dot > 0 ? name.slice(dot) : "";
      name = `${name.slice(0, 180 - ext.length)}${ext}`;
    }
    return name;
  }

  static nameFromUrl(rawOrName, kind) {
    let candidate = String(rawOrName ?? "");
    if (/^https?:\/\//i.test(candidate)) {
      try {
        const parsed = new URL(candidate);
        let decoded = parsed.pathname.split("/").filter(Boolean).pop() || "";
        for (let pass = 0; pass < 2; pass++) {
          try {
            const next = decodeURIComponent(decoded);
            if (next === decoded) break;
            decoded = next;
          } catch { break; }
        }
        candidate = decoded;
      } catch { candidate = ""; }
    }
    candidate = candidate ? MediaFavorites.sanitizeFileName(candidate) : "";
    if (!candidate) candidate = kind || "media";
    if (!/\.[A-Za-z0-9]{2,5}$/.test(candidate)) {
      const ext = MediaFavorites.extOf(rawOrName) || (kind === "gif" ? ".gif" : "");
      candidate = MediaFavorites.sanitizeFileName(`${candidate}${ext}`);
    }
    return candidate;
  }

  static buildStarIcon(filled) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "16");
    svg.setAttribute("height", "16");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", STAR_PATH);
    path.setAttribute("fill", filled ? "currentColor" : "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "2");
    path.setAttribute("stroke-linejoin", "round");
    svg.appendChild(path);
    return svg;
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notify() {
    for (const listener of [...this.listeners]) {
      try { listener(); } catch (error) { this.logger.error("listener", error); }
    }
  }

  defaultRoot() {
    try {
      const home = (typeof process !== "undefined" && process.env && (process.env.USERPROFILE || process.env.HOME)) || "";
      const join = this.path?.join ? this.path.join.bind(this.path) : (...parts) => parts.join("\\");
      return join(home || "C:\\Users\\Public", "Documents", "Favorites");
    } catch { return "Favorites"; }
  }

  getRootDir() {
    return this.settings.favoritesRoot || this.defaultRoot();
  }

  loadState() {
    try {
      const storedSettings = this.api.Data.load("settings");
      if (storedSettings && typeof storedSettings === "object") this.settings = { ...this.settings, ...storedSettings };
    } catch (error) { this.logger.error("load settings", error); }
    try {
      const storedLibrary = this.api.Data.load("library");
      if (storedLibrary && typeof storedLibrary === "object" && storedLibrary.items && typeof storedLibrary.items === "object") {
        this.library = { version: 1, items: storedLibrary.items, nativeOwnerId: storedLibrary.nativeOwnerId || null };
      }
    } catch (error) { this.logger.error("load library", error); }
  }

  saveSettings() {
    try { this.api.Data.save("settings", this.settings); } catch (error) { this.logger.error("save settings", error); }
    this.scheduleBackup();
  }

  saveLibrary() {
    try { this.api.Data.save("library", this.library); } catch (error) { this.logger.error("save library", error); }
    this.scheduleBackup();
  }

  buildBackupPayload() {
    let items = {};
    try { items = JSON.parse(JSON.stringify(this.library.items || {})); } catch { items = { ...(this.library.items || {}) }; }
    return {
      type: "MediaFavoritesBackup",
      version: 1,
      plugin: PLUGIN_ID,
      pluginVersion: (this.meta && this.meta.version) || "",
      exportedAt: Date.now(),
      settings: { ...this.settings },
      library: { version: 1, nativeOwnerId: this.library.nativeOwnerId || null, items }
    };
  }

  parseBackupPayload(raw) {
    try {
      const data = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (!data || typeof data !== "object") return null;
      const library = data.library && typeof data.library === "object" ? data.library : null;
      if (!library || !library.items || typeof library.items !== "object") return null;
      const settings = data.settings && typeof data.settings === "object" ? data.settings : null;
      return { settings, items: library.items, nativeOwnerId: library.nativeOwnerId || null, exportedAt: Number(data.exportedAt) || null };
    } catch { return null; }
  }

  getBackupPath() {
    try {
      if (!this.path) return null;
      return this.path.join(this.getRootDir(), BACKUP_FILE_NAME);
    } catch { return null; }
  }

  writeBackupNow() {
    if (!this.fs || !this.path) return null;
    try {
      const target = this.getBackupPath();
      if (!target) return null;
      this.fs.mkdirSync(this.getRootDir(), { recursive: true });
      this.fs.writeFileSync(target, JSON.stringify(this.buildBackupPayload(), null, 2), "utf8");
      this.lastBackupAt = Date.now();
      return target;
    } catch (error) { this.logger.warn("writeBackupNow", error); return null; }
  }

  scheduleBackup() {
    if (this.settings.autoBackup === false) return;
    if (this.backupTimer) return;
    const delay = Math.max(10, Number(this.backupDelayMs) || 8000);
    this.backupTimer = setTimeout(() => {
      this.backupTimer = null;
      try { this.writeBackupNow(); } catch (error) { this.logger.debug("auto backup", error); }
    }, delay);
  }

  exportBackup() {
    if (!this.fs || !this.path) { UI.showToast("File system access is unavailable.", { type: "error" }); return null; }
    const written = this.writeBackupNow();
    if (written) {
      UI.showToast(`Backup exported (${BACKUP_FILE_NAME})`, { type: "success" });
      this.logger.info(`backup exported: ${written}`);
    } else {
      UI.showToast("Backup could not be written.", { type: "error" });
    }
    return written;
  }

  findBackupFileOnDisk(fileName, folders) {
    if (!fileName || !this.fs || !this.path) return null;
    const root = this.getRootDir();
    for (const folderName of folders) {
      if (!folderName) continue;
      try {
        const target = this.path.join(root, folderName, fileName);
        if (this.fs.existsSync(target)) return { folder: folderName, fileName };
      } catch { }
    }
    return null;
  }

  applyBackupPayload(payload, options = {}) {
    const silent = !!options.silent;
    const autoDownload = options.autoDownload !== false;
    if (!payload || !payload.items) return null;
    let added = 0;
    let updated = 0;
    let reusedFiles = 0;
    if (payload.settings) {
      this.settings = { ...this.settings, ...payload.settings };
      if (typeof this.settings.favoritesRoot !== "string") this.settings.favoritesRoot = "";
      if (!this.settings.favoritesRoot) this.settings.favoritesRoot = this.defaultRoot();
      try { this.api.Data.save("settings", this.settings); } catch (error) { this.logger.warn("restore settings", error); }
    }
    if (payload.nativeOwnerId && !this.library.nativeOwnerId) this.library.nativeOwnerId = payload.nativeOwnerId;
    const pendingDownloads = [];
    for (const rawItem of Object.values(payload.items)) {
      if (!rawItem || typeof rawItem !== "object" || typeof rawItem.url !== "string" || !rawItem.url) continue;
      const url = MediaFavorites.normalizeUrl(rawItem.url);
      if (!url) continue;
      const id = MediaFavorites.idForUrl(url);
      const kind = rawItem.kind || MediaFavorites.classifyKind(url);
      const folder = MediaFavorites.folderForKind(kind);
      const incoming = {
        id, url,
        pageUrl: typeof rawItem.pageUrl === "string" ? rawItem.pageUrl : null,
        nativeKey: typeof rawItem.nativeKey === "string" ? rawItem.nativeKey : null,
        name: typeof rawItem.name === "string" && rawItem.name ? rawItem.name : MediaFavorites.nameFromUrl(url, kind),
        customName: !!rawItem.customName,
        kind, folder,
        source: typeof rawItem.source === "string" ? rawItem.source : "restore",
        addedAt: Number(rawItem.addedAt) || Date.now(),
        nativeOrder: rawItem.nativeOrder == null ? null : (Number(rawItem.nativeOrder) || null),
        width: Number(rawItem.width) || null,
        height: Number(rawItem.height) || null,
        discordFavorite: !!rawItem.discordFavorite
      };
      const fileName = typeof rawItem.fileName === "string" && rawItem.fileName ? rawItem.fileName : null;
      const savedFolder = typeof rawItem.folder === "string" ? rawItem.folder : "";
      const found = fileName ? this.findBackupFileOnDisk(fileName, [folder, savedFolder]) : null;
      const existing = this.library.items[id];
      if (!existing) {
        const item = {
          ...incoming,
          downloaded: !!found,
          fileName: found ? fileName : null,
          size: found ? (Number(rawItem.size) || 0) : 0,
          savedAt: found ? (Number(rawItem.savedAt) || Date.now()) : 0,
          tooLarge: false,
          lastError: null
        };
        this.library.items[id] = item;
        added++;
        if (found) reusedFiles++;
        else pendingDownloads.push(item);
      } else {
        existing.name = incoming.name;
        existing.customName = incoming.customName;
        if (incoming.pageUrl) existing.pageUrl = incoming.pageUrl;
        if (incoming.nativeKey) existing.nativeKey = incoming.nativeKey;
        if (incoming.nativeOrder != null) existing.nativeOrder = incoming.nativeOrder;
        if (incoming.addedAt) existing.addedAt = incoming.addedAt;
        if (incoming.width && !existing.width) existing.width = incoming.width;
        if (incoming.height && !existing.height) existing.height = incoming.height;
        existing.discordFavorite = existing.discordFavorite || incoming.discordFavorite;
        existing.kind = kind;
        existing.folder = folder;
        let hasCurrentFile = false;
        if (existing.downloaded && existing.fileName) {
          try {
            hasCurrentFile = this.fs && this.path ? this.fs.existsSync(this.path.join(this.getRootDir(), folder, existing.fileName)) : false;
          } catch { hasCurrentFile = false; }
        }
        if (hasCurrentFile) {
          reusedFiles++;
        } else if (found) {
          existing.downloaded = true;
          existing.fileName = fileName;
          existing.savedAt = Number(rawItem.savedAt) || Date.now();
          existing.size = Number(rawItem.size) || existing.size || 0;
          existing.lastError = null;
          reusedFiles++;
        } else {
          existing.downloaded = false;
          existing.fileName = null;
          existing.savedAt = 0;
          existing.lastError = null;
          pendingDownloads.push(existing);
        }
        updated++;
      }
    }
    this.ensureFolders();
    try { this.saveLibrary(); } catch (error) { this.logger.warn("restore save", error); }
    try { this.migrateGifProviderItems(); } catch { }
    try { this.migrateImageItems(); } catch { }
    if (autoDownload && this.settings.autoDownload) {
      for (const item of pendingDownloads) {
        if (this.shouldAutoDownload(item)) this.enqueueDownload(item, { auto: true });
      }
    }
    this.notify();
    try { this.refreshStars(); } catch { }
    if (!silent) UI.showToast(`Backup restored: ${added} added, ${updated} updated.`, { type: "success" });
    this.logger.info(`backup restored: added=${added} updated=${updated} filesOnDisk=${reusedFiles} pending=${pendingDownloads.length}`);
    return { added, updated, reusedFiles, pending: pendingDownloads.length };
  }

  autoRestoreBackup() {
    if (!this.fs || !this.path) return false;
    if (Object.keys(this.library.items || {}).length > 0) return false;
    const target = this.getBackupPath();
    if (!target) return false;
    try {
      if (!this.fs.existsSync(target)) return false;
      const raw = this.fs.readFileSync(target, "utf8");
      const payload = this.parseBackupPayload(raw);
      if (!payload || !payload.items || Object.keys(payload.items).length === 0) return false;
      const result = this.applyBackupPayload(payload, { silent: true, autoDownload: true });
      this.logger.info(`auto restore from backup: ${result ? result.added : 0} favorite(s) restored from ${target}`);
      return true;
    } catch (error) { this.logger.warn("autoRestoreBackup", error); return false; }
  }

  restoreBackupFromText(raw, options = {}) {
    const payload = this.parseBackupPayload(raw);
    if (!payload) { UI.showToast("Backup file is not valid.", { type: "error" }); return null; }
    const apply = () => {
      try { return this.applyBackupPayload(payload, { autoDownload: options.autoDownload !== false }); }
      catch (error) { this.logger.error("restoreBackupFromText", error); UI.showToast("Backup could not be restored.", { type: "error" }); return null; }
    };
    if (!options.ask) return apply();
    const count = Object.keys(payload.items).length;
    try {
      UI.showConfirmationModal(
        "Restore Backup",
        `Restore ${count} favorite(s) and all settings from this backup? Existing favorites are kept and updated; media files already in your favorites folder are reused and missing ones are downloaded again.`,
        { confirmText: "Restore", cancelText: "Cancel", onConfirm: () => { apply(); }, onCancel: () => { } }
      );
    } catch (error) { this.logger.warn("restore confirm", error); return apply(); }
    return null;
  }

  restoreBackupFromFolder() {
    if (!this.fs || !this.path) { UI.showToast("File system access is unavailable.", { type: "error" }); return; }
    const target = this.getBackupPath();
    if (!target) return;
    try {
      if (!this.fs.existsSync(target)) { UI.showToast("No backup file in the favorites folder yet.", { type: "error" }); return; }
      const raw = this.fs.readFileSync(target, "utf8");
      this.restoreBackupFromText(raw, { ask: true });
    } catch (error) { this.logger.warn("restoreBackupFromFolder", error); UI.showToast("Backup file could not be read.", { type: "error" }); }
  }

  ensureFolders() {
    if (!this.fs || !this.path) return;
    try {
      const root = this.getRootDir();
      this.fs.mkdirSync(root, { recursive: true });
      for (const folder of Object.values(FOLDERS)) this.fs.mkdirSync(this.path.join(root, folder), { recursive: true });
    } catch (error) { this.logger.error("ensure folders", error); }
  }

  migrateGifProviderItems() {
    let reclassified = 0;
    let filesMoved = 0;
    try {
      const root = this.getRootDir();
      for (const item of Object.values(this.library.items)) {
        if (!item || item.kind !== "video" || !MediaFavorites.isGifProviderUrl(item.url)) continue;
        const oldFolder = item.folder || FOLDERS.videos;
        item.kind = "gif";
        item.folder = FOLDERS.gifs;
        reclassified++;
        if (item.fileName && this.fs && this.path) {
          try {
            const oldPath = this.path.join(root, oldFolder, item.fileName);
            const newDir = this.path.join(root, FOLDERS.gifs);
            if (this.fs.existsSync(oldPath)) {
              this.fs.mkdirSync(newDir, { recursive: true });
              const newName = this.uniqueName(newDir, item.fileName);
              this.fs.renameSync(oldPath, this.path.join(newDir, newName));
              item.fileName = newName;
              filesMoved++;
            }
          } catch (error) { this.logger.warn("migrateGifProviderItems file", error); }
        }
      }
    } catch (error) { this.logger.error("migrateGifProviderItems", error); }
    if (reclassified) {
      this.saveLibrary();
      this.logger.info(`migrateGifProviderItems: reclassified ${reclassified} GIF(s) from Videos to Gifs (${filesMoved} file(s) moved)`);
      this.notify();
    }
    return reclassified;
  }

  migrateImageItems() {
    let reclassified = 0;
    let filesMoved = 0;
    try {
      const root = this.getRootDir();
      for (const item of Object.values(this.library.items)) {
        if (!item || item.kind !== "image" || item.folder === FOLDERS.images) continue;
        const oldFolder = item.folder || FOLDERS.other;
        item.folder = FOLDERS.images;
        reclassified++;
        if (item.fileName && this.fs && this.path) {
          try {
            const oldPath = this.path.join(root, oldFolder, item.fileName);
            const newDir = this.path.join(root, FOLDERS.images);
            if (this.fs.existsSync(oldPath)) {
              this.fs.mkdirSync(newDir, { recursive: true });
              const newName = this.uniqueName(newDir, item.fileName);
              this.fs.renameSync(oldPath, this.path.join(newDir, newName));
              item.fileName = newName;
              filesMoved++;
            }
          } catch (error) { this.logger.warn("migrateImageItems file", error); }
        }
      }
    } catch (error) { this.logger.error("migrateImageItems", error); }
    if (reclassified) {
      this.saveLibrary();
      this.logger.info(`migrateImageItems: moved ${reclassified} image(s) from Other to Images (${filesMoved} file(s) moved)`);
      this.notify();
    }
    return reclassified;
  }


  getAllItems() {
    return Object.values(this.library.items);
  }

  sortItems(items) {
    const mode = this.settings.sortBy || "newest";
    const list = [...items];
    const byName = (first, second) => String(first.name || "").localeCompare(String(second.name || ""), undefined, { sensitivity: "base" });
    switch (mode) {
      case "oldest":
        list.sort((first, second) => {
          const firstNative = first.nativeOrder != null;
          const secondNative = second.nativeOrder != null;
          if (firstNative && secondNative) {
            return ((Number(first.nativeOrder) || 0) - (Number(second.nativeOrder) || 0)) || ((first.addedAt || 0) - (second.addedAt || 0)) || byName(first, second);
          }
          return ((first.addedAt || 0) - (second.addedAt || 0)) || ((first.nativeOrder || 0) - (second.nativeOrder || 0)) || byName(first, second);
        });
        break;
      case "nameAsc":
        list.sort(byName);
        break;
      case "nameDesc":
        list.sort((first, second) => byName(second, first));
        break;
      case "largest":
        list.sort((first, second) => (second.size || 0) - (first.size || 0));
        break;
      case "smallest":
        list.sort((first, second) => (first.size || 0) - (second.size || 0));
        break;
      case "type":
        list.sort((first, second) => String(first.kind || "").localeCompare(String(second.kind || "")) || byName(first, second));
        break;
      case "newest":
      default:
        list.sort((first, second) => {
          const firstNative = first.nativeOrder != null;
          const secondNative = second.nativeOrder != null;
          if (firstNative && secondNative) {
            return ((Number(second.nativeOrder) || 0) - (Number(first.nativeOrder) || 0)) || ((second.addedAt || 0) - (first.addedAt || 0)) || byName(first, second);
          }
          return ((second.addedAt || 0) - (first.addedAt || 0)) || ((second.nativeOrder || 0) - (first.nativeOrder || 0)) || byName(first, second);
        });
        break;
    }
    return list;
  }

  getItems(tab, query) {
    const needle = String(query ?? "").trim().toLowerCase();
    const filtered = Object.values(this.library.items).filter((item) => {
      if (tab && MediaFavorites.tabForKind(item.kind) !== tab) return false;
      if (!needle) return true;
      return `${item.name || ""} ${item.url || ""} ${item.pageUrl || ""} ${item.kind || ""}`.toLowerCase().includes(needle);
    });
    return this.sortItems(filtered);
  }

  counts() {
    const result = { gifs: 0, videos: 0, images: 0, sounds: 0, other: 0 };
    for (const item of Object.values(this.library.items)) {
      const tab = MediaFavorites.tabForKind(item.kind);
      if (tab in result) result[tab]++;
    }
    return result;
  }

  isFavoriteUrl(url) {
    const normalized = MediaFavorites.normalizeUrl(url);
    if (!normalized) return false;
    return !!this.library.items[MediaFavorites.idForUrl(normalized)];
  }

  addFavorite(input) {
    if (!input || !input.url) return null;
    const url = MediaFavorites.normalizeUrl(input.url);
    if (!url) return null;
    const id = MediaFavorites.idForUrl(url);
    const existing = this.library.items[id];
    if (existing) {
      if (input.name && !existing.customName) existing.name = input.name;
      if (input.discordFavorite) existing.discordFavorite = true;
      if (input.pageUrl) existing.pageUrl = input.pageUrl;
      if (input.nativeOrder != null && existing.nativeOrder == null) existing.nativeOrder = input.nativeOrder;
      this.saveLibrary();
      this.notify();
      return existing;
    }
    const kind = input.kind || MediaFavorites.classifyKind(url);
    const item = {
      id,
      url,
      pageUrl: input.pageUrl || null,
      nativeKey: input.nativeKey || null,
      name: MediaFavorites.nameFromUrl(input.name || url, kind),
      customName: false,
      kind,
      folder: MediaFavorites.folderForKind(kind),
      source: input.source || "manual",
      addedAt: input.addedAt || Date.now(),
      nativeOrder: input.nativeOrder ?? null,
      downloaded: false,
      fileName: null,
      size: 0,
      width: input.width || null,
      height: input.height || null,
      discordFavorite: !!input.discordFavorite,
      lastError: null
    };
    this.library.items[id] = item;
    this.saveLibrary();
    this.notify();
    if (!input.skipAutoDownload && this.shouldAutoDownload(item)) this.enqueueDownload(item, { auto: true });
    return item;
  }

  removeFavorite(id, options = {}) {
    const item = this.library.items[id];
    if (!item) return;
    delete this.library.items[id];
    this.saveLibrary();
    if (item.discordFavorite && !options.skipDiscordRemoval) this.removeDiscordGifFavorite(item);
    this.notify();
    this.refreshStars();
  }

  updateSettings(patch) {
    this.settings = { ...this.settings, ...patch };
    this.saveSettings();
    if (patch && "starOutsideChat" in patch) {
      try { this.scheduleScan(); } catch { }
    }
    this.notify();
  }

  setRootDir(value) {
    const next = String(value ?? "").trim();
    if (!next) { UI.showToast("Folder path cannot be empty.", { type: "error" }); return; }
    this.settings.favoritesRoot = next;
    this.saveSettings();
    this.ensureFolders();
    UI.showToast("Favorites folder updated.", { type: "success" });
    this.notify();
  }


  getUserStore() {
    if (this._moduleCache.userStore === undefined) {
      try {
        let store = null;
        try { store = Webpack.getStore("UserStore") ?? null; } catch { store = null; }
        if (!store) {
          store = Webpack.getModule((candidate) => candidate && typeof candidate.getCurrentUser === "function" && typeof candidate.getUser === "function") ?? null;
        }
        this._moduleCache.userStore = store;
      } catch (error) { this.logger.warn("user store", error); this._moduleCache.userStore = null; }
    }
    return this._moduleCache.userStore;
  }

  getCurrentUserId() {
    try { return this.getUserStore()?.getCurrentUser?.()?.id || null; } catch { return null; }
  }

  getFrecencyStore() {
    if (!this._moduleCache.frecency) {
      try {
        const mod = Webpack.getModule((candidate) => candidate && candidate.bW && typeof candidate.bW.getCurrentValue === "function" && typeof candidate.bW.updateAsync === "function");
        this._moduleCache.frecency = mod?.bW ?? null;
      } catch (error) { this.logger.warn("frecency store", error); this._moduleCache.frecency = null; }
    }
    return this._moduleCache.frecency;
  }

  getGifActions() {
    if (!this._moduleCache.gifActions) {
      try {
        const mod = Webpack.getModule((candidate) => candidate && typeof candidate.wg === "function" && typeof candidate.Tr === "function" && typeof candidate.xo === "function");
        this._moduleCache.gifActions = mod ?? null;
      } catch (error) { this.logger.warn("gif actions", error); this._moduleCache.gifActions = null; }
    }
    return this._moduleCache.gifActions;
  }

  getProtoModule() {
    if (!this._moduleCache.proto) {
      try {
        const mod = Webpack.getModule((candidate) => candidate && typeof candidate === "object" && candidate.uz && candidate.tQ && candidate.TL && candidate.Qn && typeof candidate.uz.toBinary === "function");
        this._moduleCache.proto = mod ?? null;
      } catch (error) { this.logger.warn("proto module", error); this._moduleCache.proto = null; }
    }
    return this._moduleCache.proto;
  }

  getMessageActions() {
    if (this._moduleCache.messageActions === undefined) {
      try {
        const isActions = (candidate) => {
          const actions = candidate && candidate.A;
          if (!actions) return false;
          let keys;
          try { keys = Object.keys(actions); } catch { return false; }
          if (!Array.isArray(keys) || keys.length < 5) return false;
          if (!keys.includes("sendMessage") || !keys.includes("_sendMessage") || !keys.includes("sendStickers")) return false;
          return typeof actions.sendMessage === "function"
            && typeof actions._sendMessage === "function"
            && typeof actions.sendStickers === "function"
            && typeof actions.deleteMessage === "function"
            && typeof actions.editMessage === "function"
            && typeof actions.receiveMessage === "function";
        };
        let mod = Webpack.getModule((candidate) => {
          try { return isActions(candidate); } catch { return false; }
        });
        if (!mod) {
          mod = Webpack.getModule((candidate) => {
            try {
              const actions = candidate && candidate.A;
              if (!actions) return false;
              const keys = Object.keys(actions);
              return Array.isArray(keys) && keys.includes("sendMessage") && keys.includes("_sendMessage") && keys.includes("sendStickers");
            } catch { return false; }
          }, { searchExports: true });
        }
        const actions = mod?.A ?? null;
        this._moduleCache.messageActions = actions && typeof actions.sendMessage === "function" ? actions : null;
        if (!this._moduleCache.messageActions) this.logger.warn("message actions module was not found");
        else this.logger.info(`message actions bound (${Object.keys(actions).length} keys)`);
      } catch (error) { this.logger.warn("message actions", error); this._moduleCache.messageActions = null; }
    }
    return this._moduleCache.messageActions;
  }

  getSelectedChannelStore() {
    if (!this._moduleCache.selectedChannel) {
      try {
        let store = Webpack.getStore("SelectedChannelStore") ?? null;
        if (!store) {
          store = Webpack.getModule((candidate) => candidate && typeof candidate.getChannelId === "function" && typeof candidate.getVoiceChannelId === "function") ?? null;
        }
        this._moduleCache.selectedChannel = store;
      } catch (error) { this.logger.warn("selected channel store", error); this._moduleCache.selectedChannel = null; }
    }
    return this._moduleCache.selectedChannel;
  }

  getPendingReplyStore() {
    if (this._moduleCache.pendingReply === undefined) {
      try {
        let store = null;
        try { store = Webpack.getStore("PendingReplyStore") ?? null; } catch { store = null; }
        if (!store) {
          store = Webpack.getModule((candidate) => candidate && typeof candidate.getPendingReply === "function" && typeof candidate.getState === "function") ?? null;
        }
        this._moduleCache.pendingReply = store;
      } catch (error) { this.logger.warn("pending reply store", error); this._moduleCache.pendingReply = null; }
    }
    return this._moduleCache.pendingReply;
  }

  getHttpClient() {
    if (this._moduleCache.http === undefined) {
      try {
        const mod = Webpack.getModule((candidate) => candidate && candidate.Bo && typeof candidate.Bo.post === "function" && typeof candidate.Bo.get === "function");
        this._moduleCache.http = mod?.Bo ?? null;
      } catch (error) { this.logger.warn("http client", error); this._moduleCache.http = null; }
    }
    return this._moduleCache.http;
  }

  async refreshAttachmentUrls(urls) {
    const result = new Map();
    const list = [...new Set((urls || []).filter((url) => url && MediaFavorites.isDiscordAttachmentUrl(url)))];
    if (!list.length) return result;
    try {
      const http = this.getHttpClient();
      if (!http) return result;
      const response = await http.post({ url: "/attachments/refresh-urls", body: { attachment_urls: list }, rejectWithError: true });
      for (const entry of response?.body?.refreshed_urls || []) {
        if (entry?.original && entry?.refreshed) result.set(MediaFavorites.canonicalForId(entry.original), entry.refreshed);
      }
    } catch (error) { this.logger.warn("refreshAttachmentUrls", error); }
    return result;
  }

  async refreshItemUrl(item) {
    if (!item || !item.url) return false;
    if (!MediaFavorites.isDiscordAttachmentUrl(item.url)) return false;
    if (!this.refreshCooldown) this.refreshCooldown = new Set();
    if (this.refreshCooldown.has(item.id)) return false;
    this.refreshCooldown.add(item.id);
    setTimeout(() => this.refreshCooldown.delete(item.id), 15000);
    const map = await this.refreshAttachmentUrls([item.url]);
    const refreshed = map.get(MediaFavorites.canonicalForId(item.url));
    if (!refreshed) return false;
    item.url = MediaFavorites.normalizeUrl(refreshed);
    this.saveLibrary();
    this.notify();
    this.refreshStars();
    return true;
  }

  async refreshAllAttachmentUrls(force = false) {
    const items = Object.values(this.library.items).filter((item) => {
      if (!item.url || !MediaFavorites.isDiscordAttachmentUrl(item.url)) return false;
      if (force) return true;
      return !/[?&]ex=/.test(item.url) || MediaFavorites.isSignedUrlExpired(item.url);
    });
    if (!items.length) return;
    for (let index = 0; index < items.length; index += 50) {
      const chunk = items.slice(index, index + 50);
      const map = await this.refreshAttachmentUrls(chunk.map((item) => item.url));
      let changed = false;
      for (const item of chunk) {
        const refreshed = map.get(MediaFavorites.canonicalForId(item.url));
        if (refreshed) {
          item.url = MediaFavorites.normalizeUrl(refreshed);
          changed = true;
        }
      }
      if (changed) {
        this.saveLibrary();
        this.notify();
        this.refreshStars();
      }
    }
  }

  patchGifFavoriteLimit() {
    // Current Discord limits GIF favorites only by serialized proto size (762880 bytes, i.e. thousands
    // of favorites). Patching the proto codec's toBinary broke Discord's own updateAsync clone round-trip
    // (fromBinary(toBinary(proto))): once the favorites payload grew past 1 KB, adding/removing native GIF
    // favorites silently failed. Leave the codec untouched; our own library is unlimited anyway.
    try {
      const proto = this.getProtoModule()?.uz;
      this.logger.info(`GIF favorites codec left untouched (native size limit stays; codec ${proto ? "found" : "missing"})`);
    } catch { }
    this._protoPatched = false;
    return false;
  }

  unpatchGifFavoriteLimit() {
    if (!this._protoPatched) return;
    const proto = this.getProtoModule()?.uz;
    if (proto) {
      try {
        if (this._origToBinaryOwn) proto.toBinary = this._origToBinary;
        else delete proto.toBinary;
      } catch (error) { this.logger.error("unpatchGifFavoriteLimit", error); }
    }
    this._protoPatched = false;
  }

  getNativeGifFavorites() {
    try {
      const store = this.getFrecencyStore();
      if (!store) return null;
      const proto = store.getCurrentValue();
      const gifs = proto?.favoriteGifs?.gifs;
      if (!gifs) return [];
      // `gifs` is a protobuf map: the KEY is the GIF page URL (what Discord's GIF picker sends to chat), the value holds the media src.
      return Object.entries(gifs).filter(([, gif]) => gif).map(([key, gif]) => ({
        key: key || "",
        url: gif.url || key || "",
        src: gif.src,
        width: gif.width,
        height: gif.height,
        order: gif.order
      }));
    } catch (error) {
      this.logger.warn("getNativeGifFavorites", error);
      return null;
    }
  }

  scheduleNativeSync() {
    if (this.syncTimer) return;
    this.syncTimer = setTimeout(() => {
      this.syncTimer = null;
      this.syncNativeGifs({ autoDownloadNew: this.initialSyncDone });
    }, 700);
  }


  syncNativeGifs(options = {}) {
    const autoDownloadNew = !!options.autoDownloadNew;
    const native = this.getNativeGifFavorites();
    if (native === null) return;
    const currentUserId = this.getCurrentUserId();
    if (currentUserId) {
      if (this.library.nativeOwnerId && this.library.nativeOwnerId !== currentUserId) {
        if (!this._ownerSkipLogged) {
          this._ownerSkipLogged = true;
          this.logger.info(`native gif sync paused: signed-in account ${currentUserId} does not own the synced favorites (${this.library.nativeOwnerId})`);
        }
        return;
      }
      if (!this.library.nativeOwnerId) {
        const hasExistingNative = Object.values(this.library.items).some((item) => item && item.discordFavorite);
        if (native.length === 0 && hasExistingNative) {
          if (!this._ownerSkipLogged) {
            this._ownerSkipLogged = true;
            this.logger.info("native gif sync paused: favorites store for the current account has not loaded yet");
          }
          return;
        }
        this.library.nativeOwnerId = currentUserId;
        try { this.saveLibrary(); } catch { }
        this.logger.info(`native gif favorites owner set to account ${currentUserId}`);
      } else {
        this._ownerSkipLogged = false;
      }
    }
    const actions = this.getGifActions();
    const autoAllowed = autoDownloadNew && this.baselineTime > 0 && this.settings.autoDownload;
    const maxOrder = native.reduce((max, gif) => Math.max(max, Number(gif.order) || 0), 0);
    const bulkInitial = !this.baselineTime;
    const backfillBase = Date.now() - 30000;
    const seen = new Set();
    let added = 0;
    let changedAny = false;
    for (const gif of native) {
      let nativeKey = gif.key || gif.url || "";
      try { if (actions?.xo && nativeKey) nativeKey = actions.xo(nativeKey); } catch { }
      let pageUrl = gif.url || gif.key || "";
      pageUrl = pageUrl ? MediaFavorites.normalizeUrl(pageUrl) : "";
      if (pageUrl && MediaFavorites.isMediaFileUrl(pageUrl)) pageUrl = "";
      const mediaUrl = MediaFavorites.normalizeUrl(gif.src || gif.url || "");
      if (!mediaUrl) continue;
      const id = MediaFavorites.idForUrl(mediaUrl);
      seen.add(id);
      const order = Number(gif.order) || 0;
      const orderDelta = Math.max(0, maxOrder - order);
      const existing = this.library.items[id];
      if (!existing) {
        this.addFavorite({
          url: mediaUrl,
          pageUrl: pageUrl || null,
          nativeKey: nativeKey || null,
          nativeOrder: order || null,
          kind: "gif",
          source: "discord-gif",
          width: gif.width || null,
          height: gif.height || null,
          discordFavorite: true,
          addedAt: order ? (orderDelta === 0 ? Date.now() : backfillBase - orderDelta * 1000) : (bulkInitial ? backfillBase : Date.now()),
          skipAutoDownload: !autoAllowed
        });
        added++;
      } else {
        let changed = false;
        if (!existing.discordFavorite) { existing.discordFavorite = true; changed = true; }
        if (nativeKey && existing.nativeKey !== nativeKey) { existing.nativeKey = nativeKey; changed = true; }
        if (pageUrl && existing.pageUrl !== pageUrl) { existing.pageUrl = pageUrl; changed = true; }
        if (existing.kind !== "gif") { existing.kind = "gif"; existing.folder = FOLDERS.gifs; changed = true; }
        if (gif.width && !existing.width) { existing.width = gif.width; changed = true; }
        if (gif.height && !existing.height) { existing.height = gif.height; changed = true; }
        if (existing.nativeOrder == null) {
          if (order) existing.nativeOrder = order;
          existing.addedAt = backfillBase - orderDelta * 1000;
          changed = true;
        } else if (order > existing.nativeOrder) {
          existing.nativeOrder = order;
          existing.addedAt = Date.now();
          changed = true;
        } else if (order && order !== existing.nativeOrder) {
          existing.nativeOrder = order;
          changed = true;
        }
        if (changed) {
          this.saveLibrary();
          changedAny = true;
        }
        if (autoAllowed && !existing.downloaded && (existing.addedAt || 0) > this.baselineTime) this.enqueueDownload(existing, { auto: true });
      }
    }
    const store = this.getFrecencyStore();
    let loaded = false;
    try {
      const info = store?.getEditInfo?.();
      loaded = !!info && info.loaded !== false;
    } catch { loaded = false; }
    let removed = 0;
    const ownerAllowsRemoval = !currentUserId || !this.library.nativeOwnerId || this.library.nativeOwnerId === currentUserId;
    if (loaded && ownerAllowsRemoval) {
      if (!this.baselineTime) this.baselineTime = Date.now();
      for (const item of Object.values(this.library.items)) {
        if (!item.discordFavorite) continue;
        if (seen.has(item.id)) continue;
        delete this.library.items[item.id];
        removed++;
      }
      if (removed) this.saveLibrary();
    }
    if (added || removed || changedAny) this.notify();
    if (added || removed) this.refreshStars();
  }

  addDiscordGifFavorite(item) {
    if (!item || item.kind !== "gif") return false;
    try {
      const actions = this.getGifActions();
      if (!actions || typeof actions.wg !== "function") return false;
      const pageUrl = item.pageUrl || item.url;
      if (!pageUrl) return false;
      let key = pageUrl;
      try { if (actions.xo) key = actions.xo(pageUrl); } catch { }
      const gif = {
        url: pageUrl,
        src: item.url,
        id: key,
        width: Number(item.width) || undefined,
        height: Number(item.height) || undefined
      };
      actions.wg(gif);
      item.discordFavorite = true;
      item.nativeKey = key;
      try { this.saveLibrary(); } catch { }
      this.logger.info(`added to Discord GIF favorites: ${String(pageUrl).slice(0, 80)}`);
      try {
        setTimeout(() => {
          try {
            const native = this.getNativeGifFavorites();
            if (!Array.isArray(native)) return;
            const wantUrl = MediaFavorites.idForUrl(MediaFavorites.normalizeUrl(item.url));
            const present = native.some((entry) => entry && entry.src && MediaFavorites.idForUrl(MediaFavorites.normalizeUrl(entry.src)) === wantUrl);
            if (!present) this.logger.warn(`native GIF favorite add did not appear in Discord store: ${String(item.url).slice(0, 90)}`);
          } catch { }
        }, Math.max(10, Number(this._nativeVerifyDelayMs) || 1500));
      } catch { }
      return true;
    } catch (error) {
      this.logger.warn("addDiscordGifFavorite", error);
      return false;
    }
  }

  removeDiscordGifFavorite(item) {
    try {
      const actions = this.getGifActions();
      if (!actions || typeof actions.Tr !== "function") return;
      const key = item.nativeKey || (actions.xo ? actions.xo(item.pageUrl || item.url) : item.pageUrl || item.url);
      actions.Tr(key);
    } catch (error) { this.logger.warn("removeDiscordGifFavorite", error); }
  }

  setupDispatcher() {
    try {
      this.dispatcher = Webpack.getByKeys("dispatch", "subscribe", "register", { searchExports: true }) || Webpack.getByKeys("dispatch", "subscribe", "register");
      if (!this.dispatcher) { this.logger.warn("Dispatcher was not found."); return; }
      this.dispatchHandler = (event) => {
        if (!event || !event.type) return;
        if (event.type === "CONNECTION_OPEN") {
          this.baselineTime = this.baselineTime || Date.now();
          this.refreshAllAttachmentUrls().catch((error) => this.logger.warn("refreshAllAttachmentUrls", error));
        }
        if (event.type === "USER_SETTINGS_PROTO_UPDATE" || event.type === "CONNECTION_OPEN" || event.type === "USER_SETTINGS_UPDATE") this.scheduleNativeSync();
      };
      for (const type of ["USER_SETTINGS_PROTO_UPDATE", "CONNECTION_OPEN"]) this.dispatcher.subscribe(type, this.dispatchHandler);
    } catch (error) { this.logger.error("setupDispatcher", error); }
  }

  teardownDispatcher() {
    try {
      if (!this.dispatcher || !this.dispatchHandler) return;
      for (const type of ["USER_SETTINGS_PROTO_UPDATE", "CONNECTION_OPEN"]) {
        if (typeof this.dispatcher.unsubscribe === "function") this.dispatcher.unsubscribe(type, this.dispatchHandler);
      }
    } catch (error) { this.logger.warn("teardownDispatcher", error); }
    this.dispatcher = null;
    this.dispatchHandler = null;
  }


  shouldAutoDownload(item) {
    if (!item || !item.url) return false;
    if (!this.settings.autoDownload) return false;
    if (MediaFavorites.isRiskyUrl(item.url)) return false;
    if (item.kind === "gif" || item.kind === "video" || item.kind === "audio" || item.kind === "image") return true;
    return !!this.settings.autoDownloadFiles;
  }

  enqueueDownload(item, options = {}) {
    if (!item || !item.url) return;
    if (this.activeDownloads.has(item.id)) return;
    if (this.downloadQueue.some((job) => job.item.id === item.id)) return;
    this.downloadQueue.push({ item, options });
    this.processQueue();
  }

  async processQueue() {
    if (this.queueRunning) return;
    this.queueRunning = true;
    try {
      while (this.downloadQueue.length) {
        const job = this.downloadQueue.shift();
        await this.downloadItem(job.item, job.options);
      }
    } catch (error) {
      this.logger.error("processQueue", error);
    } finally {
      this.queueRunning = false;
      this.notify();
    }
  }

  itemPath(item) {
    if (!item || !item.fileName || !this.path) return null;
    try { return this.path.join(this.getRootDir(), item.folder || FOLDERS.other, item.fileName); }
    catch { return null; }
  }

  fileExists(item) {
    if (!item || !item.downloaded || !item.fileName) return false;
    if (!this.fs) return false;
    const filePath = this.itemPath(item);
    if (!filePath) return false;
    try { return this.fs.existsSync(filePath); } catch { return false; }
  }

  uniqueName(dir, name) {
    if (!this.fs || !this.path) return name;
    const ext = this.path.extname(name);
    const base = ext ? name.slice(0, name.length - ext.length) : name;
    let candidate = name;
    let counter = 2;
    while (this.fs.existsSync(this.path.join(dir, candidate)) && counter < 500) {
      candidate = `${base} (${counter})${ext}`;
      counter++;
    }
    return candidate;
  }

  buildFileName(item, contentType) {
    let name = item.name || "file";
    if (!/\.[A-Za-z0-9]{2,5}$/.test(name)) {
      const extension = MediaFavorites.extOf(item.url) || MediaFavorites.extFromContentType(contentType);
      if (extension) name = `${name}${extension}`;
    }
    name = MediaFavorites.sanitizeFileName(name);
    const dir = this.path.join(this.getRootDir(), item.folder || FOLDERS.other);
    return this.uniqueName(dir, name);
  }

  async downloadItem(item, options = {}) {
    if (!item || !item.url) return false;
    if (!this.fs || !this.path) {
      UI.showToast("File system access is unavailable.", { type: "error" });
      return false;
    }
    if (MediaFavorites.isRiskyUrl(item.url) && !options.allowRisky) {
      item.lastError = "Blocked unsafe file type";
      return false;
    }
    if (this.activeDownloads.has(item.id)) return false;
    this.activeDownloads.add(item.id);
    this.notify();
    let success = false;
    try {
      let response = await Net.fetch(item.url, { timeout: 60000 });
      let status = response?.status ?? 0;
      const canRefresh = MediaFavorites.isDiscordAttachmentUrl(item.url);
      if (canRefresh && (status === 401 || status === 403 || status === 404)) {
        const map = await this.refreshAttachmentUrls([item.url]);
        const refreshed = map.get(MediaFavorites.canonicalForId(item.url));
        if (refreshed) {
          item.url = MediaFavorites.normalizeUrl(refreshed);
          response = await Net.fetch(item.url, { timeout: 60000 });
          status = response?.status ?? 0;
        }
      }
      if (!response || (status && (status < 200 || status >= 300))) throw new Error(`HTTP ${status || "error"}`);
      const limitMB = Number(this.settings.maxAutoSizeMB);
      const limitBytes = Number.isFinite(limitMB) && limitMB > 0 ? limitMB * 1024 * 1024 : 0;
      const headerSize = parseInt(response.headers?.get?.("content-length") || "0", 10) || 0;
      if (options.auto && limitBytes && headerSize > limitBytes) {
        item.tooLarge = true;
        item.size = headerSize;
        item.lastError = `Skipped: larger than ${limitMB} MB auto-save limit`;
        this.notify();
        return false;
      }
      const buffer = new Uint8Array(await response.arrayBuffer());
      if (options.auto && limitBytes && buffer.length > limitBytes) {
        item.tooLarge = true;
        item.size = buffer.length;
        item.lastError = `Skipped: larger than ${limitMB} MB auto-save limit`;
        this.notify();
        return false;
      }
      const contentType = response.headers?.get?.("content-type") || "";
      const folder = this.path.join(this.getRootDir(), item.folder || FOLDERS.other);
      this.fs.mkdirSync(folder, { recursive: true });
      const fileName = item.fileName || this.buildFileName(item, contentType);
      const targetPath = this.path.join(folder, fileName);
      this.fs.writeFileSync(targetPath, buffer);
      item.fileName = fileName;
      item.downloaded = true;
      item.tooLarge = false;
      item.size = buffer.length;
      item.savedAt = Date.now();
      item.lastError = null;
      success = true;
    } catch (error) {
      item.lastError = String(error?.message || error);
      this.logger.warn("download failed", item.url, item.lastError);
    } finally {
      this.activeDownloads.delete(item.id);
      this.saveLibrary();
      this.notify();
      this.refreshStars();
    }
    return success;
  }


  async downloadAllDiscordGifFavorites() {
    const native = this.getNativeGifFavorites();
    if (native === null) {
      UI.showToast("Discord GIF favorites could not be read.", { type: "error" });
      return;
    }
    this.syncNativeGifs({ autoDownloadNew: false });
    const pending = Object.values(this.library.items).filter((item) => item.kind === "gif" && (!item.downloaded || !this.fileExists(item)));
    if (!pending.length) {
      UI.showToast("All favorite GIFs are already saved.", { type: "success" });
      return;
    }
    this.progress = { label: "Saving favorite GIFs", done: 0, total: pending.length };
    this.notify();
    let saved = 0;
    let failed = 0;
    for (const item of pending) {
      const result = await this.downloadItem(item, { allowRisky: true });
      if (result) saved++;
      else failed++;
      if (this.progress) this.progress.done++;
      this.notify();
    }
    this.progress = null;
    UI.showToast(`Saved ${saved} GIF${saved === 1 ? "" : "s"}${failed ? `, ${failed} failed` : ""}.`, { type: failed ? "warning" : "success" });
    this.notify();
  }

  async downloadMissing() {
    const missing = Object.values(this.library.items).filter((item) => !item.downloaded || !this.fileExists(item));
    if (!missing.length) {
      UI.showToast("Nothing left to download.", { type: "success" });
      return;
    }
    const targets = missing.filter((item) => !MediaFavorites.isRiskyUrl(item.url));
    const skipped = missing.length - targets.length;
    if (!targets.length) {
      UI.showToast(`${skipped} unsafe file${skipped === 1 ? "" : "s"} skipped.`, { type: "warning" });
      return;
    }
    this.progress = { label: "Saving files", done: 0, total: targets.length };
    this.notify();
    let saved = 0;
    let failed = 0;
    for (const item of targets) {
      const result = await this.downloadItem(item, {});
      if (result) saved++;
      else failed++;
      if (this.progress) this.progress.done++;
      this.notify();
    }
    this.progress = null;
    UI.showToast(`Saved ${saved} file${saved === 1 ? "" : "s"}${failed ? `, ${failed} failed` : ""}${skipped ? `, ${skipped} unsafe skipped` : ""}.`, { type: failed ? "warning" : "success" });
    this.notify();
  }

  async manualDownload(item) {
    if (!item) return;
    if (MediaFavorites.isRiskyUrl(item.url)) {
      const confirmed = await new Promise((resolve) => {
        UI.showConfirmationModal(
          "Potentially Unsafe File",
          "This file type can run code on your computer. Download it only if you trust its source.",
          {
            confirmText: "Download Anyway",
            cancelText: "Cancel",
            danger: true,
            onConfirm: () => resolve(true),
            onCancel: () => resolve(false)
          }
        );
      });
      if (!confirmed) return;
    }
    this.downloadQueue.unshift({ item, options: { allowRisky: true } });
    this.processQueue();
  }

  sendToChat(item) {
    if (!item) return false;
    try {
      const channelId = this.getSelectedChannelStore()?.getChannelId?.();
      if (!channelId) {
        this.logger.warn("sendToChat: no channel selected");
        UI.showToast("Select a text channel first.", { type: "error" });
        return false;
      }
      const actions = this.getMessageActions();
      if (!actions) {
        this.logger.warn("sendToChat: message actions unavailable");
        UI.showToast("Message actions are unavailable.", { type: "error" });
        return false;
      }
      const content = MediaFavorites.gifSendUrl(item) || item.url;
      this.logger.info(`sendToChat: channel=${channelId} url=${String(content).slice(0, 90)}${content !== item.url ? ` (media: ${String(item.url).slice(0, 70)})` : ""}`);
      const options = {};
      let replyAttached = false;
      try {
        const pending = this.getPendingReplyStore()?.getPendingReply?.(channelId);
        if (pending && pending.message && pending.channel) {
          let replyOptions = null;
          if (typeof actions.getSendMessageOptionsForReply === "function") {
            try { replyOptions = actions.getSendMessageOptionsForReply(pending); } catch { replyOptions = null; }
          }
          if (replyOptions && typeof replyOptions === "object") {
            Object.assign(options, replyOptions);
          } else {
            options.messageReference = {
              guild_id: typeof pending.channel.getGuildId === "function" ? (pending.channel.getGuildId() ?? undefined) : (pending.channel.guild_id ?? undefined),
              channel_id: pending.channel.id,
              message_id: pending.message.id
            };
            if (pending.shouldMention === false) options.allowedMentions = { replied_user: false };
          }
          replyAttached = true;
          this.logger.info(`sendToChat: replying to message ${pending.message.id}`);
        }
      } catch (error) { this.logger.debug("reply options", error); }
      const result = actions.sendMessage(
        channelId,
        { content, tts: false, invalidEmojis: [], validNonShortcutEmojis: [] },
        undefined,
        options
      );
      if (replyAttached) {
        try {
          const dispatcher = this.dispatcher || Webpack.getByKeys("dispatch", "subscribe", "register", { searchExports: true });
          dispatcher?.dispatch?.({ type: "DELETE_PENDING_REPLY", channelId });
        } catch (error) { this.logger.debug("clear pending reply", error); }
      }
      if (result && typeof result.then === "function") {
        result.then(
          () => UI.showToast("Sent to chat", { type: "success" }),
          (error) => {
            this.logger.error("sendToChat failed", error);
            UI.showToast("Could not send the item.", { type: "error" });
          }
        );
        return true;
      }
      UI.showToast("Sent to chat", { type: "success" });
      return true;
    } catch (error) {
      this.logger.error("sendToChat", error);
      UI.showToast("Could not send the item.", { type: "error" });
      return false;
    }
  }

  copyText(text) {
    const value = String(text ?? "");
    if (!value) return;
    try {
      if (typeof DiscordNative !== "undefined" && DiscordNative?.clipboard?.copy) {
        DiscordNative.clipboard.copy(value);
        UI.showToast("Copied to clipboard", { type: "success" });
        return;
      }
    } catch { }
    try {
      navigator.clipboard.writeText(value).then(() => UI.showToast("Copied to clipboard", { type: "success" }));
    } catch (error) { this.logger.warn("copyText", error); }
  }


  openItemFile(item) {
    const filePath = this.itemPath(item);
    if (!filePath) { UI.showToast("File is not saved yet.", { type: "error" }); return; }
    try { this.getShell()?.openPath?.(filePath); } catch (error) { this.logger.warn("openItemFile", error); }
  }

  showItemInFolder(item) {
    const filePath = this.itemPath(item);
    if (!filePath) { UI.showToast("File is not saved yet.", { type: "error" }); return; }
    try { this.getShell()?.showItemInFolder?.(filePath); } catch (error) { this.logger.warn("showItemInFolder", error); }
  }

  openRootFolder() {
    try {
      if (this.fs) this.fs.mkdirSync(this.getRootDir(), { recursive: true });
      this.getShell()?.openPath?.(this.getRootDir());
    } catch (error) { this.logger.warn("openRootFolder", error); }
  }

  getShell() {
    if (this._shellResolved) return this.shell;
    this._shellResolved = true;
    try {
      const electron = require("electron");
      this.shell = electron?.shell ?? null;
    } catch (error) { this.logger.warn("electron shell unavailable", error); this.shell = null; }
    return this.shell;
  }

  requestRename(item) {
    if (!item) return;
    this.renameTarget = item.id;
    this.notify();
  }

  cancelRename() {
    this.renameTarget = null;
    this.notify();
  }

  applyRename(id, rawName) {
    const item = this.library.items[id];
    if (!item) return;
    let name = MediaFavorites.sanitizeFileName(String(rawName ?? "").trim());
    if (!name) {
      UI.showToast("Name cannot be empty.", { type: "error" });
      return;
    }
    const hasExtension = /\.[A-Za-z0-9]{2,5}$/.test(name);
    if (item.downloaded && item.fileName && this.fs && this.path) {
      if (!hasExtension) {
        const extension = this.path.extname(item.fileName);
        if (extension) name = `${name}${extension}`;
      }
      const folder = this.path.join(this.getRootDir(), item.folder || FOLDERS.other);
      const oldPath = this.path.join(folder, item.fileName);
      const newPath = this.path.join(folder, name);
      if (oldPath !== newPath) {
        if (this.fs.existsSync(newPath)) {
          UI.showToast("A file with that name already exists.", { type: "error" });
          return;
        }
        try { this.fs.renameSync(oldPath, newPath); }
        catch (error) {
          this.logger.warn("applyRename", error);
          UI.showToast("Rename failed.", { type: "error" });
          return;
        }
        item.fileName = name;
      }
    } else if (!hasExtension) {
      const extension = MediaFavorites.extOf(item.url);
      if (extension) name = `${name}${extension}`;
    }
    item.name = name;
    item.customName = true;
    this.saveLibrary();
    this.renameTarget = null;
    this.notify();
    this.refreshStars();
    UI.showToast("Renamed", { type: "success" });
  }

  openItemMenu(event, item) {
    if (!item) return;
    try {
      const nativeEvent = event?.nativeEvent || event || {};
      const entries = [
        { label: "Send to Chat", action: () => this.sendToChat(item) },
        { label: "Copy Link", action: () => this.copyText(item.url) },
        { label: "Copy File Name", action: () => this.copyText(item.fileName || item.name) },
        { separator: true },
        { label: "Rename...", action: () => this.requestRename(item) },
        { label: item.downloaded ? "Re-download" : "Download", action: () => this.manualDownload(item) }
      ];
      if (item.downloaded && item.fileName) {
        entries.push({ label: "Open File", action: () => this.openItemFile(item) });
        entries.push({ label: "Show in Folder", action: () => this.showItemInFolder(item) });
      }
      entries.push({ separator: true });
      entries.push({ label: "Remove Favorite", danger: true, action: () => this.removeFavorite(item.id) });
      const x = Number(nativeEvent.clientX) || 8;
      const y = Number(nativeEvent.clientY) || 8;
      this.menuState = { x, y, entries, itemId: item.id };
      this.ensureMenuRoot();
      this.setupMenuDismiss();
      this.notify();
    } catch (error) {
      this.logger.error("openItemMenu", error);
      UI.showToast("Menu could not be opened.", { type: "error" });
    }
  }

  ensureMenuRoot() {
    if (this.menuEl && this.menuEl.isConnected) return;
    try { this.menuRoot?.unmount(); } catch { }
    const element = document.createElement("div");
    element.className = "mf-menu-root";
    element.setAttribute("data-menu-item", "true");
    document.body.appendChild(element);
    this.menuEl = element;
    this.menuRoot = ReactDOM.createRoot(element);
    this.menuRoot.render(h(ItemMenu, { plugin: this }));
  }

  setupMenuDismiss() {
    this.teardownMenuDismiss();
    const dismiss = (event) => {
      const target = event.target;
      if (target && this.menuEl && this.menuEl.contains(target)) return;
      this.closeItemMenu();
    };
    const onKey = (event) => { if (event.key === "Escape") this.closeItemMenu(); };
    const onScroll = () => this.closeItemMenu();
    try {
      document.addEventListener("mousedown", dismiss, true);
      document.addEventListener("keydown", onKey, true);
      window.addEventListener("resize", onScroll);
      window.addEventListener("scroll", onScroll, true);
    } catch { }
    this._menuDismiss = { dismiss, onKey, onScroll };
  }

  teardownMenuDismiss() {
    const handlers = this._menuDismiss;
    this._menuDismiss = null;
    if (!handlers) return;
    try {
      document.removeEventListener("mousedown", handlers.dismiss, true);
      document.removeEventListener("keydown", handlers.onKey, true);
      window.removeEventListener("resize", handlers.onScroll);
      window.removeEventListener("scroll", handlers.onScroll, true);
    } catch { }
  }

  closeItemMenu() {
    if (!this.menuState && !this.menuRoot && !this.menuEl) return;
    this.menuState = null;
    this.teardownMenuDismiss();
    const root = this.menuRoot;
    const element = this.menuEl;
    this.menuRoot = null;
    this.menuEl = null;
    if (root || element) {
      setTimeout(() => {
        try { root?.unmount(); } catch { }
        try { element?.remove(); } catch { }
      }, 0);
    }
    try { this.notify(); } catch { }
  }


  setupStars() {
    this.starClickHandler = (event) => {
      try {
        const composerBtn = event.target?.closest?.(".mf-composer-btn");
        if (composerBtn) {
          event.preventDefault();
          event.stopPropagation();
          this.toggleFavoritesFromComposer();
          return;
        }
      } catch (error) { this.logger.debug("composer click", error); }
      try {
        const layer = document.querySelector('[class*="expressionPickerPositionLayer"]');
        if (layer && event.target) {
          this.ensurePickerOverlay();
          const found = this.findTabStrip(layer) || this.findTabStrip(document);
          const strip = found?.strip ?? null;
          if (strip && strip.contains(event.target)) {
            const favTab = found.favorite ?? strip.querySelector(".mf-fav-tab");
            const target = event.target;
            const clickedFav = !!favTab && (favTab === target || favTab.contains(target));
            const custom = strip.querySelector(".mf-fav-tab");
            if (custom) {
              for (const node of strip.querySelectorAll(".mf-fav-tab-active")) node.classList.remove("mf-fav-tab-active");
              if (clickedFav && favTab === custom) custom.classList.add("mf-fav-tab-active");
            }
            this.favTabOverride = clickedFav;
            if (clickedFav && !this.pickerOpen) {
              this.pickerOpen = true;
              this.notify();
            }
            this.ensurePickerOverlay();
            setTimeout(() => this.ensurePickerOverlay(), 120);
            setTimeout(() => this.ensurePickerOverlay(), 400);
          }
        }
      } catch (error) { this.logger.debug("tab click", error); }
      const button = event.target?.closest?.(".mf-star");
      if (!button) return;
      event.preventDefault();
      event.stopPropagation();
      const url = button.dataset.mfUrl;
      if (!url) return;
      const id = MediaFavorites.idForUrl(url);
      const existing = this.library.items[id];
      if (existing) {
        this.removeFavorite(id);
        UI.showToast("Removed from favorites", { type: "info" });
      } else {
        const added = this.addFavorite({
          url,
          name: button.dataset.mfName || undefined,
          kind: button.dataset.mfKind || undefined,
          width: Number(button.dataset.mfW) || undefined,
          height: Number(button.dataset.mfH) || undefined,
          source: "chat"
        });
        if (added) {
          if (added.kind === "gif") this.addDiscordGifFavorite(added);
          UI.showToast("Added to favorites", { type: "success" });
        }
      }
      this.refreshStars();
    };
    this.starContextHandler = (event) => {
      const button = event.target?.closest?.(".mf-star");
      if (!button) return;
      const id = MediaFavorites.idForUrl(button.dataset.mfUrl || "");
      const item = this.library.items[id];
      if (!item) return;
      event.preventDefault();
      event.stopPropagation();
      this.openItemMenu(event, item);
    };
    document.addEventListener("click", this.starClickHandler, true);
    document.addEventListener("contextmenu", this.starContextHandler, true);
    this.pointerHandler = (event) => {
      this._pointer = { x: event.clientX, y: event.clientY };
      if (this._hoverAssistMarked) this.clearHoverAssist();
    };
    this.pointerOutHandler = (event) => {
      if (event && event.relatedTarget) return;
      this._pointer = null;
      this.clearHoverAssist();
    };
    document.addEventListener("mousemove", this.pointerHandler, true);
    document.addEventListener("mouseout", this.pointerOutHandler, true);
  }

  teardownStars() {
    if (typeof document === "undefined") return;
    if (this.starClickHandler) document.removeEventListener("click", this.starClickHandler, true);
    if (this.starContextHandler) document.removeEventListener("contextmenu", this.starContextHandler, true);
    if (this.pointerHandler) document.removeEventListener("mousemove", this.pointerHandler, true);
    if (this.pointerOutHandler) document.removeEventListener("mouseout", this.pointerOutHandler, true);
    this.starClickHandler = null;
    this.starContextHandler = null;
    this.pointerHandler = null;
    this.pointerOutHandler = null;
    if (this._hoverAssistTimer) {
      try { clearTimeout(this._hoverAssistTimer); } catch { }
      this._hoverAssistTimer = null;
    }
    this._hoverAssistMarked = false;
    this._pointer = null;
    document.querySelectorAll(".mf-star").forEach((node) => node.remove());
    document.querySelectorAll(".mf-host").forEach((node) => node.classList.remove("mf-host"));
    document.querySelectorAll(".mf-composer-wrap").forEach((node) => node.remove());
    document.querySelectorAll(".mf-float-host").forEach((node) => node.remove());
  }

  createStarButton(url, name, kind) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "mf-star";
    button.dataset.mfUrl = url;
    button.dataset.mfName = name || "";
    button.dataset.mfKind = kind || "";
    button.title = "Add to favorites";
    button.setAttribute("aria-label", "Add to favorites");
    button.appendChild(MediaFavorites.buildStarIcon(false));
    return button;
  }

  refreshStarState(button) {
    if (!button) return;
    const active = this.isFavoriteUrl(button.dataset.mfUrl);
    button.classList.toggle("mf-on", active);
    button.title = active ? "Remove from favorites" : "Add to favorites";
    button.setAttribute("aria-label", button.title);
    button.replaceChildren(MediaFavorites.buildStarIcon(active));
  }

  refreshStars() {
    if (typeof document === "undefined") return;
    document.querySelectorAll(".mf-star").forEach((button) => this.refreshStarState(button));
  }

  scheduleScan() {
    if (this.scanTimer) return;
    this.scanTimer = setTimeout(() => {
      this.scanTimer = null;
      this.scanMedia();
    }, 350);
  }

  startObserver() {
    this.observer = new MutationObserver(() => this.scheduleScan());
    this.observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["src", "href", "srcset"] });
    this.viewportHandler = () => {
      this.scheduleScan();
      this.scheduleHoverAssist();
    };
    window.addEventListener("resize", this.viewportHandler);
    window.addEventListener("scroll", this.viewportHandler, true);
    this.scheduleScan();
    this.maintenanceTimer = setInterval(() => this.scheduleScan(), 15000);
    // Lightweight hover watchdog: keeps the star visible under a stationary cursor
    // even when Chromium does not refresh :hover (scrolls, late DOM updates, virtualization).
    if (this.hoverWatchTimer) clearInterval(this.hoverWatchTimer);
    this.hoverWatchTimer = setInterval(() => {
      try { this.applyHoverAssist(); } catch (error) { this.logger.debug("hover watchdog", error); }
    }, 600);
  }

  stopObserver() {
    try { this.observer?.disconnect(); } catch { }
    this.observer = null;
    if (this.viewportHandler) {
      try {
        window.removeEventListener("resize", this.viewportHandler);
        window.removeEventListener("scroll", this.viewportHandler, true);
      } catch { }
      this.viewportHandler = null;
    }
    if (this.maintenanceTimer) clearInterval(this.maintenanceTimer);
    this.maintenanceTimer = null;
    if (this.hoverWatchTimer) clearInterval(this.hoverWatchTimer);
    this.hoverWatchTimer = null;
  }


  scanMedia() {
    if (typeof document === "undefined" || !document.body) return;
    let found = 0;
    let added = 0;
    try {
      const nodes = document.querySelectorAll('img[src], img[srcset], video[src], video source[src], audio[src], audio source[src], a[href]');
      for (const node of nodes) {
        try {
          const result = this.processCandidate(node);
          if (result) found++;
          if (result === "added") added++;
        } catch (error) { }
      }
    } catch (error) { this.logger.debug("scanMedia", error); }
    if (!this.settings.starOutsideChat) {
      try {
        document.querySelectorAll(".mf-star").forEach((button) => {
          const host = button.parentElement;
          if (host && !this.isInChat(host)) button.remove();
        });
      } catch (error) { this.logger.debug("prune stars", error); }
    }
    try {
      document.querySelectorAll(".mf-star").forEach((star) => {
        const host = star.parentElement;
        if (host && !host.classList.contains("mf-host")) host.classList.add("mf-host");
      });
    } catch (error) { this.logger.debug("repair stars", error); }
    this._scanCount = (this._scanCount || 0) + 1;
    this._scanFound = found;
    this._scanAdded = (this._scanAdded || 0) + added;
    if (!this._scanLogged && this._scanCount >= 3) {
      this._scanLogged = true;
      this.logger.info(`media scan active: ${found} attachment elements visible, ${this._scanAdded} favorite buttons injected`);
    }
    try { this.ensurePickerOverlay(); } catch (error) { this.logger.debug("ensurePickerOverlay", error); }
    try { this.ensureComposerButton(); } catch (error) { this.logger.debug("ensureComposerButton", error); }
    try { this.updateComposerButtonState(); } catch (error) { this.logger.debug("updateComposerButtonState", error); }
    try { if (this.floatEl && this.floatEl.isConnected) this.positionFloatingHost(); } catch (error) { this.logger.debug("positionFloatingHost", error); }
    try { this.scheduleHoverAssist(); } catch (error) { this.logger.debug("scheduleHoverAssist", error); }
  }

  processCandidate(element) {
    const tag = element.tagName;
    const rawUrl = tag === "A" ? element.getAttribute("href") : (element.currentSrc || element.getAttribute("src"));
    if (!rawUrl) return null;
    const isAnchor = tag === "A";
    const isAttachment = MediaFavorites.isAttachmentMediaUrl(rawUrl);
    const isGeneric = !isAnchor && !isAttachment && MediaFavorites.isGenericMediaUrl(rawUrl);
    if (!isAttachment && !isGeneric) {
      if (/tenor|klipy|giphy|imgur|gif|mp4|webm|media|attachment|embed/i.test(String(rawUrl))) {
        this.probe("url-not-media", element, `url=${String(rawUrl).slice(0, 110)}; chain=${this.describeChain(element, 4)}`);
      }
      return null;
    }
    if (element.closest(".mf-picker-host, .mf-panel, .mf-modal, .mf-backdrop")) return null;
    const url = MediaFavorites.normalizeUrl(rawUrl);
    if (!url) return null;
    let host = element.closest('[class*="imageWrapper_"], [class*="videoWrapper_"], [class*="mosaicItem"], [class*="clickableWrapper_"], [class*="visualMediaItem"], [class*="fileWrapper_"], [class*="attachment_"]');
    if (!host) host = element.parentElement;
    // Never mount the star inside a replaced element (video/img/picture/source/anchor): it would not render there.
    for (let guard = 0; host && guard < 5 && ["IMG", "VIDEO", "SOURCE", "AUDIO", "PICTURE", "A", "CANVAS"].includes(host.tagName); guard++) {
      host = host.parentElement;
    }
    // Prefer the outer media wrapper over Discord's inner click-through overlay.
    for (let guard = 0; host && guard < 3; guard++) {
      const hostCls = typeof host.className === "string" ? host.className : "";
      if (/clickableWrapper_/.test(hostCls) && host.parentElement) { host = host.parentElement; continue; }
      break;
    }
    if (!host || host === document.body) {
      this.probe("no-host", element, `url=${String(rawUrl).slice(0, 110)}; chain=${this.describeChain(element, 5)}`);
      return null;
    }
    if (!this.settings.starOutsideChat && !this.isInChat(host)) {
      const chain = this.describeChain(host, 6);
      if (/message|chat|embed|gif/i.test(chain)) this.probe("outside-chat", host, `url=${String(rawUrl).slice(0, 100)}; chain=${chain}`);
      return null;
    }
    const width = Number(element.videoWidth || element.naturalWidth) || 0;
    const height = Number(element.videoHeight || element.naturalHeight) || 0;
    const existing = Array.from(host.children).find((child) => child.classList?.contains("mf-star"));
    if (existing) {
      if (!host.classList.contains("mf-host")) host.classList.add("mf-host");
      if (existing.dataset.mfUrl !== url) {
        existing.dataset.mfUrl = url;
        existing.dataset.mfName = MediaFavorites.nameFromUrl(url, "");
        existing.dataset.mfKind = MediaFavorites.classifyKind(url);
        this.refreshStarState(existing);
      }
      if (width && existing.dataset.mfW !== String(width)) {
        existing.dataset.mfW = String(width);
        existing.dataset.mfH = String(height || 0);
      }
      return "existing";
    }
    host.classList.add("mf-host");
    const button = this.createStarButton(url, MediaFavorites.nameFromUrl(url, ""), MediaFavorites.classifyKind(url));
    if (width) button.dataset.mfW = String(width);
    if (height) button.dataset.mfH = String(height);
    this.refreshStarState(button);
    host.appendChild(button);
    let hostName = "";
    try { hostName = new URL(url).hostname; } catch { }
    this.probe("inject", host, `url=${url.slice(0, 100)}; chain=${this.describeChain(host, 4)}`, hostName);
    return "added";
  }

  describeChain(node, depth = 5) {
    const parts = [];
    try {
      let cur = node;
      for (let i = 0; cur && i < depth; i++, cur = cur.parentElement) {
        const cls = typeof cur.className === "string" && cur.className.trim() ? "." + cur.className.trim().split(/\s+/).slice(0, 2).join(".") : "";
        const id = cur.id ? "#" + String(cur.id).slice(0, 30) : "";
        parts.push(`${cur.tagName || "?"}${id}${cls}`);
      }
    } catch { }
    return parts.join(" < ");
  }

  probe(reason, element, extra = "", sigExtra = "") {
    try {
      if (!this._probeSeen) this._probeSeen = new Set();
      const tag = element && element.tagName ? element.tagName : "?";
      const cls = element && typeof element.className === "string" ? element.className.split(/\s+/)[0] || "" : "";
      const sig = `${reason}|${tag}|${cls}|${sigExtra || ""}`;
      if (this._probeSeen.has(sig) || this._probeSeen.size >= 120) return;
      this._probeSeen.add(sig);
      this.logger.info(`probe ${reason} | tag=${tag} cls=${cls} | ${extra}`);
    } catch { }
  }

  isInChat(node) {
    try {
      if (!node || typeof node.closest !== "function") return false;
      if (node.closest('[data-list-id="chat-messages"]')) return true;
      if (node.closest('li[id^="chat-messages-"]')) return true;
      if (node.closest('[id^="chat-messages-"]')) return true;
      if (node.closest('[class*="messageListItem"]')) return true;
      return false;
    } catch { return false; }
  }

  scheduleHoverAssist() {
    if (this._hoverAssistTimer) return;
    this._hoverAssistTimer = setTimeout(() => {
      this._hoverAssistTimer = null;
      this.applyHoverAssist();
    }, 80);
  }

  clearHoverAssist() {
    this._hoverAssistMarked = false;
    try {
      document.querySelectorAll(".mf-star.mf-hover").forEach((button) => button.classList.remove("mf-hover"));
    } catch { }
  }

  findStarForNode(node) {
    try {
      let cur = node;
      for (let depth = 0; cur && depth < 14; depth++, cur = cur.parentElement || null) {
        const children = cur.children;
        if (children) {
          const list = Array.from(children);
          const star = list.find((child) => child.classList?.contains("mf-star"));
          if (star) return star;
          const hostSibling = list.find((child) => child.classList?.contains("mf-host"));
          if (hostSibling) {
            const siblingStar = Array.from(hostSibling.children || []).find((child) => child.classList?.contains("mf-star"));
            if (siblingStar) return siblingStar;
          }
        }
      }
      if (node && typeof node.querySelector === "function") {
        const deep = node.querySelector(".mf-star");
        if (deep) return deep;
      }
    } catch { }
    return null;
  }

  findMediaNear(node) {
    try {
      const mediaTags = ["IMG", "VIDEO", "SOURCE", "AUDIO"];
      if (node && mediaTags.includes(node.tagName)) return node;
      let cur = node;
      for (let depth = 0; cur && depth < 3; depth++, cur = cur.parentElement || null) {
        if (typeof cur.querySelector === "function") {
          const found = cur.querySelector("video[src], video source[src], audio[src], audio source[src], img[src], img[srcset]");
          if (found) return found;
        }
      }
    } catch { }
    return null;
  }

  applyHoverAssist() {
    if (typeof document === "undefined" || typeof document.elementFromPoint !== "function") return;
    const pointer = this._pointer;
    if (!pointer) return;
    try {
      const under = document.elementFromPoint(pointer.x, pointer.y);
      let target = this.findStarForNode(under);
      if (!target && under && (under.tagName === "VIDEO" || under.tagName === "IMG" || /image|video|gif|embed|media|overlay|wrapper|content|mosaic|attachment|click|placeholder/i.test(typeof under.className === "string" ? under.className : ""))) {
        const candidate = this.findMediaNear(under);
        if (candidate) {
          let added = null;
          try { added = this.processCandidate(candidate); } catch { }
          if (added === "added") {
            let hostName = "";
            try { hostName = new URL(candidate.currentSrc || candidate.getAttribute?.("src") || "").hostname; } catch { }
            this.probe("assist-inject", candidate, `chain=${this.describeChain(candidate, 4)}`, hostName);
          }
          target = this.findStarForNode(under);
        }
        if (!target) this.probe("assist-no-star", under, `chain=${this.describeChain(under, 5)}`);
      }
      document.querySelectorAll(".mf-star.mf-hover").forEach((button) => { if (button !== target) button.classList.remove("mf-hover"); });
      if (target) {
        if (!target.classList.contains("mf-hover")) target.classList.add("mf-hover");
        this._hoverAssistMarked = true;
        const host = target.parentElement;
        if (host && !host.classList.contains("mf-host")) host.classList.add("mf-host");
      }
    } catch (error) { this.logger.debug("applyHoverAssist", error); }
  }

  findTabStrip(scope) {
    if (!scope) return null;
    let nodes;
    try { nodes = scope.querySelectorAll('button, [role="tab"], [role="button"]'); }
    catch { return null; }
    const groups = new Map();
    for (const node of nodes) {
      try {
        if (node.closest && node.closest(".mf-picker-host, .mf-panel, .mf-modal-root")) continue;
      } catch { }
      const label = `${node.textContent || ""}`.trim();
      if (!label || label.length > 30) continue;
      const parent = node.parentElement;
      if (!parent) continue;
      let entry = groups.get(parent);
      if (!entry) {
        entry = { favorite: null, tabs: [] };
        groups.set(parent, entry);
      }
      if (node.classList?.contains("mf-fav-tab") || /favo[u]?r/i.test(label)) entry.favorite = node;
      else if (/emoji|^gif|sticker|çıkart/i.test(label)) entry.tabs.push(node);
    }
    for (const [parent, entry] of groups) {
      if (entry.favorite) return { strip: parent, favorite: entry.favorite };
    }
    for (const [parent, entry] of groups) {
      if (entry.tabs.length >= 2) return { strip: parent, favorite: null };
    }
    return null;
  }

  findFavoritesTab(strip) {
    if (!strip) return null;
    const custom = strip.querySelector?.(".mf-fav-tab");
    if (custom) return custom;
    const nodes = strip.querySelectorAll('button, [role="tab"], [role="button"]');
    for (const node of nodes) {
      const label = `${node.textContent || ""} ${node.getAttribute?.("aria-label") || ""}`;
      if (/favo[u]?r/i.test(label)) return node;
    }
    return null;
  }

  tabIsActive(tab) {
    if (!tab) return false;
    let node = tab;
    for (let depth = 0; depth < 4 && node && node.getAttribute; depth++, node = node.parentElement) {
      const cls = typeof node.className === "string" ? node.className : "";
      if (/(^|[\s_-])(selected|active)/i.test(cls)) return true;
      if (node.getAttribute("aria-selected") === "true" || node.getAttribute("aria-pressed") === "true" || node.getAttribute("aria-current") === "true" || node.getAttribute("data-active") === "true") return true;
    }
    return !!tab.querySelector?.('[class*="selected"], [class*="active"]');
  }

  ensureCustomFavoritesTab(strip) {
    if (!strip) return null;
    const existing = strip.querySelector(".mf-fav-tab");
    if (existing) return existing;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "mf-fav-tab";
    const icon = document.createElement("span");
    icon.className = "mf-fav-tab-icon";
    icon.appendChild(MediaFavorites.buildStarIcon(true));
    const label = document.createElement("span");
    label.textContent = "Favorites";
    button.appendChild(icon);
    button.appendChild(label);
    strip.appendChild(button);
    return button;
  }

  findPopoutBox(strip) {
    if (!strip) return null;
    let stripRect;
    try { stripRect = strip.getBoundingClientRect(); } catch { return null; }
    if (stripRect.width < 100) {
      let up = strip.parentElement;
      for (let depth = 0; depth < 3 && up; depth++, up = up.parentElement) {
        const parentRect = up.getBoundingClientRect();
        if (parentRect.width >= 100 && parentRect.width <= 1000 && parentRect.height > 0 && parentRect.height <= 120) {
          stripRect = parentRect;
          break;
        }
      }
    }
    let node = strip.parentElement;
    for (let depth = 0; depth < 8 && node && node !== document.body; depth++, node = node.parentElement) {
      let rect;
      try { rect = node.getBoundingClientRect(); } catch { continue; }
      if (rect.width >= stripRect.width - 6 && rect.width <= 1000 && rect.height >= 140 && rect.bottom >= stripRect.bottom + 60) return node;
    }
    return null;
  }

  positionPickerHost(strip, box) {
    const host = this.pickerHost;
    if (!host || !box) return;
    let boxRect;
    try { boxRect = box.getBoundingClientRect(); } catch { return; }
    if (!boxRect || boxRect.width < 30 || boxRect.height < 60) return;
    let top = 44;
    if (strip) {
      try {
        const stripRect = strip.getBoundingClientRect();
        if (stripRect.height > 0 && stripRect.bottom > boxRect.top && stripRect.bottom < boxRect.bottom) {
          top = Math.max(0, stripRect.bottom + 4 - boxRect.top);
        }
      } catch { }
    }
    host.style.top = `${Math.round(top)}px`;
    host.style.left = "0px";
    host.style.width = `${Math.round(boxRect.width)}px`;
    host.style.height = `${Math.max(60, Math.round(boxRect.height - top))}px`;
  }

  ensurePickerOverlay() {
    const positionLayer = document.querySelector('[class*="expressionPickerPositionLayer"]');
    if (!positionLayer) {
      if ((this.pickerHost || this.pickerLayerEl) && !this._pickerCloseTimer) {
        this._pickerCloseTimer = setTimeout(() => {
          this._pickerCloseTimer = null;
          if (document.querySelector('[class*="expressionPickerPositionLayer"]')) return;
          if (this.pickerHost) this.destroyPickerHost();
          this.pickerLayerEl = null;
          this.pickerSessionFresh = true;
        }, 700);
      }
      return;
    }
    if (this._pickerCloseTimer) {
      clearTimeout(this._pickerCloseTimer);
      this._pickerCloseTimer = null;
    }
    if (this.pickerSessionFresh || this.pickerLayerEl === null) {
      this.pickerSessionFresh = false;
      this.favTabOverride = null;
      this.pickerOpen = true;
    }
    this.pickerLayerEl = positionLayer;
    const found = this.findTabStrip(positionLayer) || this.findTabStrip(document);
    const strip = found?.strip ?? null;
    let favTab = found?.favorite ?? null;
    let customTab = false;
    if (!favTab && strip) {
      favTab = this.ensureCustomFavoritesTab(strip);
      customTab = true;
    }
    const box = this.findPopoutBox(strip);
    if (!box) return;
    let host = this.pickerHost;
    if (!host || !host.isConnected) {
      if (host) this.destroyPickerHost(false);
      host = document.createElement("div");
      host.className = "mf-picker-host mf-hidden";
      host.setAttribute("data-menu-item", "true");
      this.pickerHost = host;
      this.pickerReactRoot = ReactDOM.createRoot(host);
      this.renderPickerOverlay();
      this.logger.info("favorites panel attached to the GIF picker");
    }
    if (this.pickerBoxEl !== box || host.parentElement !== box) {
      try {
        const boxPosition = getComputedStyle(box).position;
        if (boxPosition !== "absolute" && boxPosition !== "fixed" && boxPosition !== "relative" && boxPosition !== "sticky") box.classList.add("mf-picker-root");
      } catch { box.classList.add("mf-picker-root"); }
      box.appendChild(host);
      this.pickerBoxEl = box;
    }
    this.positionPickerHost(strip, box);
    let active = false;
    if (favTab) {
      const customActive = customTab ? favTab.classList.contains("mf-fav-tab-active") : false;
      active = customActive || this.favTabOverride === true;
    }
    host.classList.toggle("mf-hidden", !active);
    if (this.pickerHostActive !== active) {
      this.pickerHostActive = active;
      this.logger.info(`favorites tab ${active ? "opened" : "closed"}`);
    }
  }

  renderPickerOverlay() {
    if (!this.pickerReactRoot) return;
    try { this.pickerReactRoot.render(h(PickerOverlay, { plugin: this })); }
    catch (error) { this.logger.error("renderPickerOverlay", error); }
  }

  destroyPickerHost(resetState = true) {
    try { this.pickerReactRoot?.unmount(); } catch { }
    this.pickerReactRoot = null;
    try { this.pickerHost?.remove(); } catch { }
    this.pickerHost = null;
    this.pickerHostActive = null;
    try { this.pickerBoxEl?.classList.remove("mf-picker-root"); } catch { }
    this.pickerBoxEl = null;
    if (resetState) {
      this.favTabOverride = null;
      try {
        for (const node of document.querySelectorAll(".mf-fav-tab")) node.remove();
      } catch { }
    }
  }


  findComposerGifButton() {
    try {
      const wrappers = document.querySelectorAll('[class*="expression-picker-chat-input-button"], [class*="expressionPickerChatInputButton"]');
      for (const wrapper of wrappers) {
        if (wrapper.classList?.contains("mf-composer-wrap")) continue;
        const inner = wrapper.querySelector("button, [role='button']");
        const label = `${wrapper.getAttribute("aria-label") || ""} ${inner?.getAttribute?.("aria-label") || ""} ${inner?.textContent || ""} ${wrapper.textContent || ""}`;
        if (/gif/i.test(label)) return wrapper;
      }
      const buttons = document.querySelectorAll('button[aria-label]');
      for (const button of buttons) {
        if (button.closest(".mf-composer-wrap")) continue;
        if (/gif/i.test(button.getAttribute("aria-label") || "")) {
          return button.closest('[class*="expression-picker-chat-input-button"]') || button;
        }
      }
    } catch (error) { this.logger.debug("findComposerGifButton", error); }
    return null;
  }

  ensureComposerButton() {
    if (typeof document === "undefined") return;
    try {
      const gifWrapper = this.findComposerGifButton();
      if (!gifWrapper || !gifWrapper.parentElement) return;
      let wrap = document.querySelector(".mf-composer-wrap");
      if (wrap && wrap.parentElement === gifWrapper.parentElement && wrap.nextElementSibling === gifWrapper) return;
      if (wrap) wrap.remove();
      wrap = document.createElement("div");
      wrap.className = "mf-composer-wrap expression-picker-chat-input-button";
      wrap.setAttribute("data-menu-item", "true");
      const composerButton = document.createElement("button");
      composerButton.type = "button";
      composerButton.className = "mf-composer-btn";
      composerButton.setAttribute("aria-label", "Favorites");
      composerButton.title = "Favorites";
      composerButton.appendChild(MediaFavorites.buildStarIcon(true));
      wrap.appendChild(composerButton);
      gifWrapper.parentElement.insertBefore(wrap, gifWrapper);
      this.composerWrap = wrap;
      if (!this._composerLogged) {
        this._composerLogged = true;
        this.logger.info("favorites button added next to the GIF button");
      }
    } catch (error) { this.logger.debug("ensureComposerButton", error); }
  }

  updateComposerButtonState() {
    if (typeof document === "undefined") return;
    const wrap = document.querySelector(".mf-composer-wrap");
    if (!wrap) return;
    const host = this.pickerHost;
    const overlayActive = !!host && host.isConnected && !host.classList.contains("mf-hidden");
    const floatActive = !!this.floatEl && this.floatEl.isConnected;
    wrap.classList.toggle("mf-composer-on", !!(overlayActive || floatActive));
  }

  positionFloatingHost() {
    const host = this.floatEl;
    if (!host || !host.isConnected) return;
    try {
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 720;
      const width = Math.min(440, vw - 16);
      const height = Math.min(560, Math.round(vh * 0.72));
      let left = 16;
      let bottom = 90;
      const btn = document.querySelector(".mf-composer-btn");
      if (btn) {
        const rect = btn.getBoundingClientRect();
        if (rect && rect.width > 0) {
          left = Math.round(rect.left + rect.width / 2 - width / 2);
          left = Math.min(Math.max(8, left), Math.max(8, vw - width - 8));
          bottom = Math.max(8, Math.round(vh - rect.top + 8));
        }
      }
      host.style.left = `${left}px`;
      host.style.bottom = `${bottom}px`;
      host.style.width = `${width}px`;
      host.style.height = `${height}px`;
    } catch (error) { this.logger.debug("positionFloatingHost", error); }
  }

  openFloatingFavorites() {
    if (this.floatEl && this.floatEl.isConnected) {
      this.positionFloatingHost();
      return;
    }
    if (this.floatEl) this.closeFloatingFavorites(false);
    const host = document.createElement("div");
    host.className = "mf-float-host";
    host.setAttribute("data-menu-item", "true");
    document.body.appendChild(host);
    this.floatEl = host;
    this.floatRoot = ReactDOM.createRoot(host);
    this.floatRoot.render(h(FloatingFavorites, { plugin: this }));
    this.positionFloatingHost();
    this.floatOutside = (event) => {
      if (!this.floatEl || !this.floatEl.isConnected) return;
      const target = event.target;
      if (target && (this.floatEl.contains(target) || target.closest?.(".mf-composer-btn") || target.closest?.(".mf-menu-root"))) return;
      this.closeFloatingFavorites();
    };
    document.addEventListener("mousedown", this.floatOutside, true);
    this.floatKey = (event) => { if (event.key === "Escape") this.closeFloatingFavorites(); };
    document.addEventListener("keydown", this.floatKey, true);
    this.updateComposerButtonState();
    this.logger.info("favorites popup opened");
  }

  closeFloatingFavorites(notify = true) {
    try { this.closeItemMenu(); } catch { }
    if (this.floatOutside) {
      try { document.removeEventListener("mousedown", this.floatOutside, true); } catch { }
      this.floatOutside = null;
    }
    if (this.floatKey) {
      try { document.removeEventListener("keydown", this.floatKey, true); } catch { }
      this.floatKey = null;
    }
    try { this.floatRoot?.unmount(); } catch { }
    this.floatRoot = null;
    try { this.floatEl?.remove(); } catch { }
    this.floatEl = null;
    this.updateComposerButtonState();
    if (notify) {
      this.notify();
      this.logger.info("favorites popup closed");
    }
  }

  toggleFavoritesFromComposer() {
    try {
      if (this.floatEl && this.floatEl.isConnected) {
        this.closeFloatingFavorites();
        return;
      }
      this.openFloatingFavorites();
    } catch (error) { this.logger.debug("toggleFavoritesFromComposer", error); }
  }

  openManager() {
    if (this.modalEl) return;
    try {
      const element = document.createElement("div");
      element.className = "mf-modal-root";
      element.setAttribute("data-menu-item", "true");
      document.body.appendChild(element);
      this.modalEl = element;
      this.modalRoot = ReactDOM.createRoot(element);
      this.modalRoot.render(h(ModalShell, { plugin: this }));
    } catch (error) { this.logger.error("openManager", error); }
  }

  closeManager() {
    try { this.closeItemMenu(); } catch { }
    try { this.modalRoot?.unmount(); } catch { }
    this.modalRoot = null;
    try { this.modalEl?.remove(); } catch { }
    this.modalEl = null;
    if (this.renameTarget) this.renameTarget = null;
    this.notify();
  }

  start() {
    if (this.started) return;
    this.started = true;
    try { this.fs = require("fs"); } catch (error) { this.logger.error("fs unavailable", error); this.fs = null; }
    try { this.path = require("path"); } catch (error) { this.logger.error("path unavailable", error); this.path = null; }
    this.loadState();
    if (!this.settings.favoritesRoot) {
      this.settings.favoritesRoot = this.defaultRoot();
      this.saveSettings();
    }
    this.ensureFolders();
    try { this.autoRestoreBackup(); } catch (error) { this.logger.warn("autoRestoreBackup", error); }
    try { this.migrateGifProviderItems(); } catch (error) { this.logger.warn("migrateGifProviderItems", error); }
    try { this.migrateImageItems(); } catch (error) { this.logger.warn("migrateImageItems", error); }
    this.patchGifFavoriteLimit();
    this.setupDispatcher();
    this.setupStars();
    try { this.api.DOM.addStyle("MediaFavoritesStyles", MediaFavorites.css()); } catch (error) { this.logger.error("inject styles", error); }
    this.startObserver();
    this.initialSyncDone = false;
    this.pickerSessionFresh = true;
    this.pickerLayerEl = null;
    this._scanLogged = false;
    this._scanCount = 0;
    this._scanAdded = 0;
    setTimeout(() => {
      try {
        this.syncNativeGifs({ autoDownloadNew: false });
        this.initialSyncDone = true;
        this.refreshStars();
        this.notify();
        this.refreshAllAttachmentUrls().catch((error) => this.logger.warn("refreshAllAttachmentUrls", error));
      } catch (error) { this.logger.error("initial sync", error); }
    }, 1500);
    this.logger.info(`Started v${(this.meta && this.meta.version) || "?"} (starOutsideChat=${!!this.settings.starOutsideChat})`);
  }

  stop() {
    if (!this.started) return;
    this.started = false;
    try { if (this.syncTimer) clearTimeout(this.syncTimer); } catch { }
    this.syncTimer = null;
    try { if (this.scanTimer) clearTimeout(this.scanTimer); } catch { }
    this.scanTimer = null;
    try { if (this._composerOpenTimer) clearInterval(this._composerOpenTimer); } catch { }
    this._composerOpenTimer = null;
    try { if (this._pickerCloseTimer) clearTimeout(this._pickerCloseTimer); } catch { }
    this._pickerCloseTimer = null;
    try { if (this.backupTimer) clearTimeout(this.backupTimer); } catch { }
    this.backupTimer = null;
    try { this.stopObserver(); } catch (error) { this.logger.warn("stopObserver", error); }
    try { this.teardownDispatcher(); } catch (error) { this.logger.warn("teardownDispatcher", error); }
    try { this.teardownStars(); } catch (error) { this.logger.warn("teardownStars", error); }
    try { this.closeManager(); } catch { }
    try { this.closeFloatingFavorites(false); } catch { }
    try { this.closeItemMenu(); } catch { }
    try { this.destroyPickerHost(); } catch { }
    try { this.unpatchGifFavoriteLimit(); } catch (error) { this.logger.warn("unpatchGifFavoriteLimit", error); }
    try { this.api.DOM.removeStyle("MediaFavoritesStyles"); } catch { }
    this.downloadQueue = [];
    this.progress = null;
    this.renameTarget = null;
    this.notify();
    this.logger.info("Stopped");
  }

  getSettingsPanel() {
    return () => h(Panel, { plugin: this, modal: false });
  }
}


const MF_CSS = `
.mf-host { position: relative !important; }

/* Discord's own GIF favorite button is replaced by our star button inside chat messages. */
[data-list-id="chat-messages"] [class*="gifFavoriteButton_"] { display: none !important; }

.mf-star {
  position: absolute;
  top: 6px;
  right: 6px;
  z-index: 3;
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.55);
  color: #ffffff;
  cursor: pointer;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.15s ease, background 0.15s ease, transform 0.15s ease, color 0.15s ease;
}

.mf-host:hover > .mf-star,
.mf-host:focus-within > .mf-star,
.mf-star:focus-visible,
.mf-star.mf-hover,
.mf-star.mf-menu-open {
  opacity: 1;
  pointer-events: auto;
}

.mf-star:hover {
  opacity: 1;
  background: rgba(0, 0, 0, 0.82);
  transform: scale(1.06);
}

.mf-star.mf-on {
  color: #f5c518;
  background: rgba(0, 0, 0, 0.7);
}

.mf-composer-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
}

.mf-composer-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--interactive-normal, #b5bac1);
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}

.mf-composer-btn:hover {
  background: var(--background-modifier-hover, rgba(255, 255, 255, 0.06));
  color: var(--interactive-hover, #dbdee1);
}

.mf-composer-wrap.mf-composer-on .mf-composer-btn { color: #f5c518; }

.mf-picker-root { position: relative !important; }

.mf-picker-host {
  position: absolute;
  top: 0;
  left: 0;
  width: 0;
  height: 0;
  z-index: 70;
  pointer-events: none;
}

.mf-picker-host.mf-hidden { display: none; }

.mf-picker-host > * { pointer-events: auto; }

.mf-fav-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--text-normal, #dbdee1);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

.mf-fav-tab:hover { background: var(--background-modifier-hover, rgba(255, 255, 255, 0.06)); }

.mf-fav-tab.mf-fav-tab-active {
  background: var(--brand-500, #5865f2);
  color: #ffffff;
}

.mf-fav-tab-icon { display: flex; align-items: center; }

.mf-picker-pill {
  position: absolute;
  top: 8px;
  right: 8px;
  display: flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 12px;
  border: none;
  border-radius: 8px;
  background: var(--brand-500, #5865f2);
  color: #ffffff;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.35);
}

.mf-picker-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  background: var(--background-primary, #313338);
  border-radius: 8px;
  overflow: hidden;
}

.mf-picker-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px;
  border-bottom: 1px solid var(--background-modifier-accent, rgba(255, 255, 255, 0.08));
}

.mf-picker-head-actions { display: flex; gap: 6px; }

.mf-hint {
  flex: 1;
  min-width: 0;
  padding: 0 8px;
  text-align: right;
  font-size: 11px;
  color: var(--text-muted, #949ba4);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.mf-picker-body {
  flex: 1;
  overflow-y: auto;
  padding: 10px;
}

.mf-picker-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px 0 10px;
}

.mf-float-host {
  position: fixed;
  z-index: 100000;
  display: flex;
  flex-direction: column;
  background: var(--background-primary, #313338);
  border-radius: 12px;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.55);
  overflow: hidden;
}

.mf-float-panel {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.mf-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  color: var(--text-normal, #dbdee1);
  font-size: 14px;
}

.mf-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.mf-title {
  font-size: 18px;
  font-weight: 700;
  color: var(--header-primary, #ffffff);
}

.mf-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.mf-tabs { display: flex; gap: 6px; flex-wrap: wrap; }

.mf-tab {
  padding: 6px 10px;
  border: none;
  border-radius: 8px;
  background: var(--background-secondary, #2b2d31);
  color: var(--text-normal, #dbdee1);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}

.mf-tab:hover { background: var(--background-secondary-alt, #232428); }

.mf-tab.mf-active {
  background: var(--brand-500, #5865f2);
  color: #ffffff;
}


.mf-input {
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--background-modifier-accent, rgba(255, 255, 255, 0.12));
  border-radius: 8px;
  background: var(--background-tertiary, #1e1f22);
  color: var(--text-normal, #dbdee1);
  font-size: 13px;
  outline: none;
}

.mf-input:focus { border-color: var(--brand-500, #5865f2); }

.mf-select {
  height: 32px;
  padding: 0 8px;
  border: 1px solid var(--background-modifier-accent, rgba(255, 255, 255, 0.12));
  border-radius: 8px;
  background: var(--background-tertiary, #1e1f22);
  color: var(--text-normal, #dbdee1);
  font-size: 13px;
  outline: none;
  cursor: pointer;
}

.mf-range {
  width: 100%;
  height: 24px;
  accent-color: var(--brand-500, #5865f2);
  cursor: pointer;
}

.mf-search { flex: 1; min-width: 140px; }

.mf-grow { flex: 1; min-width: 160px; }

.mf-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(148px, 1fr));
  gap: 10px;
  max-height: 400px;
  overflow-y: auto;
  padding: 2px 4px 2px 0;
}

.mf-card {
  position: relative;
  display: flex;
  flex-direction: column;
  background: var(--background-secondary, #2b2d31);
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid transparent;
  cursor: pointer;
  transition: border-color 0.15s ease, transform 0.15s ease;
}

.mf-card:hover {
  border-color: var(--brand-500, #5865f2);
  transform: translateY(-1px);
}

.mf-thumb-wrap {
  width: 100%;
  height: 106px;
  background: var(--background-tertiary, #1e1f22);
}

.mf-thumb {
  width: 100%;
  height: 106px;
  object-fit: cover;
  display: block;
  background: var(--background-tertiary, #1e1f22);
}

.mf-thumb-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 32px;
}

.mf-badge {
  position: absolute;
  top: 6px;
  left: 6px;
  padding: 2px 6px;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.65);
  color: #ffe08a;
  font-size: 10px;
  font-weight: 600;
}

.mf-badge-ok { color: #7ee787; }

.mf-badge-warn { color: #ffb454; }

.mf-card-actions {
  position: absolute;
  top: 6px;
  right: 6px;
  display: flex;
  gap: 4px;
  opacity: 0;
  transition: opacity 0.15s ease;
}

.mf-card:hover .mf-card-actions { opacity: 1; }

.mf-iconbtn {
  width: 26px;
  height: 26px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.68);
  color: #ffffff;
  cursor: pointer;
  transition: background 0.15s ease;
}

.mf-iconbtn:hover { background: rgba(0, 0, 0, 0.9); }

.mf-close { background: var(--background-secondary, #2b2d31); }

.mf-card-name {
  padding: 6px 8px;
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--text-normal, #dbdee1);
}

.mf-empty {
  padding: 22px 10px;
  border-radius: 10px;
  background: var(--background-secondary, #2b2d31);
  color: var(--text-muted, #949ba4);
  font-size: 13px;
  text-align: center;
}


.mf-settings {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border-radius: 10px;
  background: var(--background-secondary, #2b2d31);
}

.mf-section-title {
  font-size: 13px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.02em;
  color: var(--text-muted, #949ba4);
}

.mf-field { display: flex; flex-direction: column; gap: 6px; }

.mf-field-label { font-size: 12px; font-weight: 600; color: var(--text-normal, #dbdee1); }

.mf-field-row { display: flex; gap: 6px; align-items: center; }

.mf-field-row-wrap { flex-wrap: wrap; }

.mf-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.mf-toggle-label { font-size: 13px; font-weight: 600; }

.mf-toggle-note { font-size: 12px; color: var(--text-muted, #949ba4); margin-top: 2px; }

.mf-switch {
  position: relative;
  width: 40px;
  height: 22px;
  flex: 0 0 auto;
  border: none;
  border-radius: 11px;
  background: var(--background-tertiary, #1e1f22);
  cursor: pointer;
  transition: background 0.15s ease;
}

.mf-switch.mf-switch-on { background: var(--brand-500, #5865f2); }

.mf-switch-knob {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #ffffff;
  transition: transform 0.15s ease;
}

.mf-switch.mf-switch-on .mf-switch-knob { transform: translateX(18px); }

.mf-btn {
  height: 32px;
  padding: 0 12px;
  border: none;
  border-radius: 8px;
  background: var(--background-tertiary, #1e1f22);
  color: var(--text-normal, #dbdee1);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s ease;
}

.mf-btn:hover { background: var(--background-secondary-alt, #232428); }

.mf-btn-primary { background: var(--brand-500, #5865f2); color: #ffffff; }

.mf-btn-primary:hover { background: var(--brand-560, #4752c4); }

.mf-progress { font-size: 12px; color: var(--text-muted, #949ba4); }

.mf-backdrop {
  position: fixed;
  inset: 0;
  z-index: 200000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.62);
}

.mf-modal {
  width: min(900px, 92vw);
  max-height: 86vh;
  overflow-y: auto;
  padding: 18px;
  border-radius: 12px;
  background: var(--background-primary, #313338);
  box-shadow: 0 14px 44px rgba(0, 0, 0, 0.55);
}

.mf-dialog-backdrop {
  position: fixed;
  inset: 0;
  z-index: 200100;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.55);
}

.mf-dialog {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: min(420px, 90vw);
  padding: 16px;
  border-radius: 12px;
  background: var(--background-primary, #313338);
  box-shadow: 0 14px 44px rgba(0, 0, 0, 0.55);
}

.mf-dialog-title { font-size: 15px; font-weight: 700; color: var(--header-primary, #ffffff); }

.mf-dialog-actions { display: flex; justify-content: flex-end; gap: 8px; }

.mf-menu-root {
  position: fixed;
  left: 0;
  top: 0;
  width: 0;
  height: 0;
  z-index: 400000;
}

.mf-menu {
  position: fixed;
  z-index: 400000;
  min-width: 192px;
  max-width: 280px;
  padding: 6px;
  border-radius: 10px;
  background: var(--background-floating, #111214);
  border: 1px solid var(--background-modifier-accent, rgba(255, 255, 255, 0.08));
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.mf-menu-item {
  display: block;
  width: 100%;
  padding: 7px 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--interactive-normal, #dbdee1);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
}

.mf-menu-item:hover { background: var(--brand-500, #5865f2); color: #ffffff; }

.mf-menu-danger { color: var(--text-danger, #f23f43); }

.mf-menu-danger:hover { background: var(--status-danger, #f23f43); color: #ffffff; }

.mf-menu-sep { height: 1px; margin: 4px 6px; background: var(--background-modifier-accent, rgba(255, 255, 255, 0.08)); }
`;

MediaFavorites.css = () => MF_CSS;


function IconStar({ filled }) {
  return h("svg", { viewBox: "0 0 24 24", width: 16, height: 16, "aria-hidden": "true" },
    h("path", { d: STAR_PATH, fill: filled ? "currentColor" : "none", stroke: "currentColor", strokeWidth: 2, strokeLinejoin: "round" }));
}

function IconSend() {
  return h("svg", { viewBox: "0 0 24 24", width: 14, height: 14, "aria-hidden": "true" },
    h("path", { d: "M2 21l21-9L2 3v7l15 2-15 2z", fill: "currentColor" }));
}

function IconMore() {
  return h("svg", { viewBox: "0 0 24 24", width: 15, height: 15, "aria-hidden": "true" },
    h("circle", { cx: 5, cy: 12, r: 2, fill: "currentColor" }),
    h("circle", { cx: 12, cy: 12, r: 2, fill: "currentColor" }),
    h("circle", { cx: 19, cy: 12, r: 2, fill: "currentColor" }));
}

function IconClose() {
  return h("svg", { viewBox: "0 0 24 24", width: 14, height: 14, "aria-hidden": "true" },
    h("path", { d: "M18 6 6 18M6 6l12 12", stroke: "currentColor", strokeWidth: 2.4, strokeLinecap: "round" }));
}

function usePlugin(plugin) {
  const [, bump] = React.useState(0);
  React.useEffect(() => plugin.subscribe(() => bump((value) => value + 1)), [plugin]);
}

function Toggle({ label, note, checked, onChange }) {
  return h("div", { className: "mf-toggle" },
    h("div", { className: "mf-toggle-info" },
      h("div", { className: "mf-toggle-label" }, label),
      note ? h("div", { className: "mf-toggle-note" }, note) : null),
    h("button", {
      type: "button",
      role: "switch",
      "aria-checked": !!checked,
      className: `mf-switch${checked ? " mf-switch-on" : ""}`,
      onClick: () => onChange(!checked)
    }, h("span", { className: "mf-switch-knob" })));
}

function useLazyMount() {
  const ref = React.useRef(null);
  const [visible, setVisible] = React.useState(false);
  React.useEffect(() => {
    if (visible) return;
    const node = ref.current;
    if (!node) return;
    if (typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisible(true);
        observer.disconnect();
      }
    }, { rootMargin: "250px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [visible]);
  return [ref, visible];
}

function previewVideoUrl(url) {
  const value = String(url || "");
  if (!value) return value;
  return value.includes("#") ? value : `${value}#t=0.1`;
}

function MediaThumb({ plugin, item }) {
  const [ref, visible] = useLazyMount();
  const [failed, setFailed] = React.useState(false);
  const videoRef = React.useRef(null);
  React.useEffect(() => { setFailed(false); }, [item.url]);
  const ext = MediaFavorites.extOf(item.url);
  let kind = item.kind;
  if (VIDEO_EXTENSIONS.has(ext)) kind = "video";
  else if (ext === ".gif" || IMAGE_EXTENSIONS.has(ext)) kind = "image";
  else if (AUDIO_EXTENSIONS.has(ext)) kind = "audio";
  else if (kind === "gif" || kind === "image") kind = "image";
  const handleError = () => {
    if (failed) return;
    try {
      Promise.resolve(plugin.refreshItemUrl(item)).then((refreshed) => {
        if (!refreshed) setFailed(true);
      }).catch(() => setFailed(true));
    } catch { setFailed(true); }
  };
  const startHoverPreview = () => {
    const node = videoRef.current;
    if (!node) return;
    try {
      const started = node.play();
      if (started && typeof started.catch === "function") started.catch(() => {});
    } catch { /* autoplay blocked or element not ready */ }
  };
  const stopHoverPreview = () => {
    const node = videoRef.current;
    if (!node) return;
    try {
      node.pause();
      if (Number.isFinite(node.duration) && node.duration > 0) {
        try { node.currentTime = Math.min(0.1, node.duration); } catch { /* seek before metadata */ }
      }
    } catch { /* ignore */ }
  };
  if (kind === "video") {
    if (failed) return h("div", { className: "mf-thumb mf-thumb-icon" }, "🎞");
    return h("div", {
      className: "mf-thumb-wrap",
      ref,
      onMouseEnter: startHoverPreview,
      onMouseLeave: stopHoverPreview
    },
      visible ? h("video", {
        ref: videoRef,
        className: "mf-thumb",
        src: previewVideoUrl(item.url),
        muted: true,
        loop: true,
        preload: "metadata",
        playsInline: true,
        referrerPolicy: "no-referrer",
        onError: handleError
      }) : null);
  }
  if (kind === "image" || kind === "gif") {
    if (failed) return h("div", { className: "mf-thumb mf-thumb-icon" }, item.kind === "gif" ? "🎞" : "🖼");
    return h("div", { className: "mf-thumb-wrap", ref },
      visible ? h("img", {
        className: "mf-thumb",
        src: item.url,
        alt: "",
        loading: "lazy",
        referrerPolicy: "no-referrer",
        onError: handleError
      }) : null);
  }
  return h("div", { className: "mf-thumb mf-thumb-icon" }, kind === "audio" ? "♪" : "📄");
}

function MediaCard({ plugin, item }) {
  const pending = plugin.activeDownloads.has(item.id);
  const badge = pending ? "Saving..." : item.downloaded ? "Saved" : item.tooLarge ? "Too large" : "Not saved";
  const badgeClass = item.downloaded ? " mf-badge-ok" : item.tooLarge ? " mf-badge-warn" : "";
  return h("div", {
    className: "mf-card",
    title: `${item.name} — click to send to chat`,
    onClick: (event) => {
      event.preventDefault();
      event.stopPropagation();
      plugin.sendToChat(item);
    },
    onContextMenu: (event) => {
      event.preventDefault();
      event.stopPropagation();
      plugin.openItemMenu(event.nativeEvent || event, item);
    }
  },
    h(MediaThumb, { plugin, item }),
    h("div", { className: `mf-badge${badgeClass}` }, badge),
    h("div", { className: "mf-card-actions" },
      h("button", { type: "button", className: "mf-iconbtn", title: "More options", onClick: (event) => { event.stopPropagation(); plugin.openItemMenu(event.nativeEvent || event, item); } }, h(IconMore))),
    h("div", { className: "mf-card-name" }, item.name));
}

function MediaGrid({ plugin, items, emptyText }) {
  if (!items.length) return h("div", { className: "mf-empty" }, emptyText || "Nothing here yet.");
  return h("div", { className: "mf-grid" }, items.map((item) => h(MediaCard, { key: item.id, plugin, item })));
}

function ItemMenu({ plugin }) {
  usePlugin(plugin);
  const menu = plugin.menuState;
  const boxRef = React.useRef(null);
  const [pos, setPos] = React.useState(null);
  React.useEffect(() => {
    if (!menu) { setPos(null); return; }
    const node = boxRef.current;
    if (!node) return;
    let rect;
    try { rect = node.getBoundingClientRect(); } catch { return; }
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    let left = menu.x;
    let top = menu.y;
    if (rect.width > 0 && left + rect.width > vw - 8) left = Math.max(8, vw - rect.width - 8);
    if (rect.height > 0 && top + rect.height > vh - 8) top = Math.max(8, vh - rect.height - 8);
    setPos({ left, top });
  }, [menu]);
  if (!menu) return null;
  const style = pos
    ? { left: `${pos.left}px`, top: `${pos.top}px` }
    : { left: `${menu.x}px`, top: `${menu.y}px`, visibility: "hidden" };
  return h("div", {
    className: "mf-menu",
    ref: boxRef,
    style,
    role: "menu",
    onContextMenu: (event) => { event.preventDefault(); event.stopPropagation(); }
  },
    (menu.entries || []).map((entry, index) => entry && entry.separator
      ? h("div", { key: `sep-${index}`, className: "mf-menu-sep", role: "separator" })
      : h("button", {
          key: `${index}-${entry.label}`,
          type: "button",
          role: "menuitem",
          className: `mf-menu-item${entry.danger ? " mf-menu-danger" : ""}`,
          onClick: (event) => {
            event.preventDefault();
            event.stopPropagation();
            const action = entry.action;
            plugin.closeItemMenu();
            try { action(); } catch (error) { plugin.logger.error("menu action", error); }
          }
        }, entry.label)));
}

function TabBar({ plugin, tab, onTab }) {
  const counts = plugin.counts();
  return h("div", { className: "mf-tabs" },
    TAB_ORDER.map((id) => h("button", {
      key: id,
      type: "button",
      className: `mf-tab${tab === id ? " mf-active" : ""}`,
      onClick: () => onTab(id)
    }, `${TAB_LABELS[id]} (${counts[id] || 0})`)));
}

const SORT_OPTIONS = [
  ["newest", "Newest first"],
  ["oldest", "Oldest first"],
  ["nameAsc", "Name A-Z"],
  ["nameDesc", "Name Z-A"],
  ["largest", "Largest first"],
  ["smallest", "Smallest first"],
  ["type", "By type"]
];

function SortSelect({ plugin }) {
  const value = plugin.settings.sortBy || "newest";
  return h("select", {
    className: "mf-select",
    title: "Sort favorites",
    value,
    onChange: (event) => plugin.updateSettings({ sortBy: event.target.value })
  }, SORT_OPTIONS.map(([id, label]) => h("option", { key: id, value: id }, label)));
}


function RenameDialog({ plugin }) {
  const item = plugin.library.items[plugin.renameTarget];
  const [value, setValue] = React.useState(item ? (item.fileName || item.name) : "");
  if (!item) return null;
  const close = () => plugin.cancelRename();
  return h("div", { className: "mf-dialog-backdrop", onMouseDown: (event) => { if (event.target === event.currentTarget) close(); } },
    h("div", { className: "mf-dialog" },
      h("div", { className: "mf-dialog-title" }, "Rename Favorite"),
      h("input", {
        className: "mf-input",
        value,
        autoFocus: true,
        spellCheck: false,
        onChange: (event) => setValue(event.target.value),
        onKeyDown: (event) => {
          if (event.key === "Enter") plugin.applyRename(item.id, value);
          if (event.key === "Escape") close();
        }
      }),
      h("div", { className: "mf-dialog-actions" },
        h("button", { type: "button", className: "mf-btn", onClick: close }, "Cancel"),
        h("button", { type: "button", className: "mf-btn mf-btn-primary", onClick: () => plugin.applyRename(item.id, value) }, "Save"))));
}

function BackupSection({ plugin }) {
  const inputRef = React.useRef(null);
  const onFilePicked = (event) => {
    try {
      const file = event.target && event.target.files && event.target.files[0];
      if (event.target) event.target.value = "";
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => { plugin.restoreBackupFromText(String(reader.result || ""), { ask: true }); };
      reader.onerror = () => UI.showToast("Backup file could not be read.", { type: "error" });
      reader.readAsText(file);
    } catch (error) { plugin.logger.warn("backup file pick", error); }
  };
  const backupPath = plugin.getBackupPath();
  return h("div", { className: "mf-field" },
    h("label", { className: "mf-field-label" }, "Backup & Restore"),
    h("div", { className: "mf-toggle-note" },
      "Exports all settings and every favorite (names, order, tabs) without the media files. "
      + "Automatic backups are written to: " + (backupPath || "favorites folder")),
    h("div", { className: "mf-field-row mf-field-row-wrap" },
      h("button", { type: "button", className: "mf-btn mf-btn-primary", onClick: () => plugin.exportBackup() }, "Export Backup"),
      h("button", { type: "button", className: "mf-btn", onClick: () => plugin.restoreBackupFromFolder() }, "Restore From Folder"),
      h("button", { type: "button", className: "mf-btn", onClick: () => { try { inputRef.current?.click(); } catch { } } }, "Restore From File...")),
    h("input", {
      ref: inputRef,
      type: "file",
      accept: ".json,application/json",
      style: { display: "none" },
      onChange: onFilePicked
    }));
}

function SettingsSection({ plugin }) {
  const [root, setRoot] = React.useState(plugin.getRootDir());
  React.useEffect(() => { setRoot(plugin.getRootDir()); }, [plugin.settings.favoritesRoot]);
  const progress = plugin.progress;
  return h("div", { className: "mf-settings" },
    h("div", { className: "mf-section-title" }, "Settings"),
    h("div", { className: "mf-field" },
      h("label", { className: "mf-field-label" }, "Favorites folder"),
      h("div", { className: "mf-field-row" },
        h("input", { className: "mf-input mf-grow", value: root, spellCheck: false, onChange: (event) => setRoot(event.target.value) }),
        h("button", { type: "button", className: "mf-btn", onClick: () => plugin.setRootDir(root) }, "Apply"),
        h("button", { type: "button", className: "mf-btn", onClick: () => plugin.openRootFolder() }, "Open Folder"))),
    h(Toggle, {
      label: "Auto-save favorited media",
      note: "GIFs, images, videos and audio are saved right after favoriting.",
      checked: !!plugin.settings.autoDownload,
      onChange: (value) => plugin.updateSettings({ autoDownload: value })
    }),
    h(Toggle, {
      label: "Auto-save other files",
      note: "Executable and archive files are never saved automatically.",
      checked: !!plugin.settings.autoDownloadFiles,
      onChange: (value) => plugin.updateSettings({ autoDownloadFiles: value })
    }),
    h(Toggle, {
      label: "Automatic backup",
      note: "Keeps a full backup file (settings + favorites list, no media files) inside the favorites folder.",
      checked: plugin.settings.autoBackup !== false,
      onChange: (value) => plugin.updateSettings({ autoBackup: value })
    }),
    h(Toggle, {
      label: "Favorite button outside chat",
      note: "Off: the star only appears on media inside chat messages. On: also on profiles, banners, game icons and other non-chat media.",
      checked: !!plugin.settings.starOutsideChat,
      onChange: (value) => plugin.updateSettings({ starOutsideChat: value })
    }),
    h("div", { className: "mf-field" },
      h("label", { className: "mf-field-label" }, `Auto-save size limit: ${Number(plugin.settings.maxAutoSizeMB) > 0 ? `${Number(plugin.settings.maxAutoSizeMB)} MB` : "no limit"}`),
      h("div", { className: "mf-field-row" },
        h("input", {
          type: "range",
          className: "mf-range mf-grow",
          min: 0,
          max: 200,
          step: 1,
          value: Math.max(0, Math.min(200, Number(plugin.settings.maxAutoSizeMB) || 0)),
          onChange: (event) => plugin.updateSettings({ maxAutoSizeMB: Number(event.target.value) })
        })),
      h("div", { className: "mf-toggle-note" }, "Files larger than this are not saved automatically (0 = no limit). Manual downloads always work.")),
    h("div", { className: "mf-field-row mf-field-row-wrap" },
      h("button", { type: "button", className: "mf-btn mf-btn-primary", onClick: () => plugin.downloadAllDiscordGifFavorites() }, "Download All Favorite GIFs"),
      h("button", { type: "button", className: "mf-btn", onClick: () => plugin.downloadMissing() }, "Download Missing Files"),
      h("button", { type: "button", className: "mf-btn", onClick: () => { plugin.syncNativeGifs({ autoDownloadNew: false }); UI.showToast("Discord GIF favorites synced", { type: "success" }); } }, "Sync Discord GIF Favorites")),
    h(BackupSection, { plugin }),
    progress ? h("div", { className: "mf-progress" }, `${progress.label}: ${progress.done}/${progress.total}`) : null);
}

function Panel({ plugin, modal, onClose }) {
  usePlugin(plugin);
  const [tab, setTabState] = React.useState(plugin.uiTab || "gifs");
  const setTab = (value) => { plugin.uiTab = value; setTabState(value); };
  const [query, setQuery] = React.useState("");
  const items = plugin.getItems(tab, query);
  const renameOpen = !!plugin.renameTarget && !!plugin.library.items[plugin.renameTarget];
  return h("div", { className: "mf-panel" },
    h("div", { className: "mf-header" },
      h("div", { className: "mf-title" }, "Media Favorites"),
      modal ? h("button", { type: "button", className: "mf-iconbtn mf-close", title: "Close", onClick: onClose }, h(IconClose)) : null),
    h("div", { className: "mf-toolbar" },
      h(TabBar, { plugin, tab, onTab: setTab }),
      h("input", { className: "mf-input mf-search", placeholder: "Search favorites", value: query, spellCheck: false, onChange: (event) => setQuery(event.target.value) }),
      h(SortSelect, { plugin })),
    h(MediaGrid, { plugin, items, emptyText: "Nothing in this tab yet. Use the star button on any media to add it." }),
    h(SettingsSection, { plugin }),
    renameOpen ? h(RenameDialog, { plugin }) : null);
}


function FloatingFavorites({ plugin }) {
  usePlugin(plugin);
  const [tab, setTabState] = React.useState(plugin.uiTab || "gifs");
  const setTab = (value) => { plugin.uiTab = value; setTabState(value); };
  const [query, setQuery] = React.useState("");
  const items = plugin.getItems(tab, query);
  return h("div", { className: "mf-float-panel" },
    h("div", { className: "mf-picker-head" },
      h(TabBar, { plugin, tab, onTab: setTab }),
      h("div", { className: "mf-picker-head-actions" },
        h("button", { type: "button", className: "mf-iconbtn", title: "Manage favorites", onClick: () => plugin.openManager() }, h(IconMore)),
        h("button", { type: "button", className: "mf-iconbtn", title: "Close", onClick: () => plugin.closeFloatingFavorites() }, h(IconClose)))),
    h("div", { className: "mf-picker-toolbar" },
      h("input", { className: "mf-input mf-search", placeholder: "Search favorites", value: query, spellCheck: false, onChange: (event) => setQuery(event.target.value) }),
      h(SortSelect, { plugin })),
    h("div", { className: "mf-picker-body" },
      h(MediaGrid, { plugin, items, emptyText: query ? "No favorites match your search." : "No favorites yet. Click the star on any media to add it." })),
    plugin.renameTarget && plugin.library.items[plugin.renameTarget] ? h(RenameDialog, { plugin }) : null);
}

function PickerOverlay({ plugin }) {
  usePlugin(plugin);
  const [tab, setTabState] = React.useState(plugin.uiTab || "gifs");
  const setTab = (value) => { plugin.uiTab = value; setTabState(value); };
  const [query, setQuery] = React.useState("");
  if (!plugin.pickerOpen) {
    return h("button", {
      type: "button",
      className: "mf-picker-pill",
      title: "Open Media Favorites",
      onClick: () => { plugin.pickerOpen = true; plugin.notify(); }
    }, h(IconStar, { filled: true }), h("span", null, "Favorites"));
  }
  const items = plugin.getItems(tab, query);
  return h("div", { className: "mf-picker-overlay" },
    h("div", { className: "mf-picker-head" },
      h(TabBar, { plugin, tab, onTab: setTab }),
      h("span", { className: "mf-hint" }, "Click a card to send to chat"),
      h("div", { className: "mf-picker-head-actions" },
        h("button", { type: "button", className: "mf-iconbtn", title: "Manage favorites", onClick: () => plugin.openManager() }, h(IconMore)),
        h("button", { type: "button", className: "mf-iconbtn", title: "Close", onClick: () => { plugin.pickerOpen = false; plugin.notify(); } }, h(IconClose)))),
    h("div", { className: "mf-picker-toolbar" },
      h("input", { className: "mf-input mf-search", placeholder: "Search favorites", value: query, spellCheck: false, onChange: (event) => setQuery(event.target.value) }),
      h(SortSelect, { plugin })),
    h("div", { className: "mf-picker-body" },
      h(MediaGrid, { plugin, items, emptyText: query ? "No favorites match your search." : "No favorites yet. Click the star on any media to add it." })),
    plugin.renameTarget && plugin.library.items[plugin.renameTarget] ? h(RenameDialog, { plugin }) : null);
}

function ModalShell({ plugin }) {
  React.useEffect(() => {
    const onKey = (event) => { if (event.key === "Escape") plugin.closeManager(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [plugin]);
  return h("div", { className: "mf-backdrop", onMouseDown: (event) => { if (event.target === event.currentTarget) plugin.closeManager(); } },
    h("div", { className: "mf-modal" },
      h(Panel, { plugin, modal: true, onClose: () => plugin.closeManager() })));
}

module.exports = MediaFavorites;

