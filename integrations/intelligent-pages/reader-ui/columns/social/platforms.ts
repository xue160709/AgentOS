import type { PlatformId, PlatformMeta } from "./types";

export const STORAGE_KEY = "reader.followers.v1" as const;

const BILIBILI_META: PlatformMeta = {
  id: "bilibili",
  name: "B站",
  color: "#fb7299",
  aliases: ["bilibili", "b站", "哔哩哔哩", "bili"],
};

const XHS_META: PlatformMeta = {
  id: "xhs",
  name: "小红书",
  color: "#ff2442",
  aliases: ["xhs", "小红书", "xiaohongshu", "red"],
};

const DOUYIN_META: PlatformMeta = {
  id: "douyin",
  name: "抖音",
  color: "#2563eb",
  aliases: ["douyin", "抖音", "dy"],
};

const CHANNELS_META: PlatformMeta = {
  id: "channels",
  name: "视频号",
  color: "#f59e0b",
  aliases: ["channels", "视频号", "微信视频号", "sph"],
};

const WECHAT_META: PlatformMeta = {
  id: "wechat",
  name: "公众号",
  color: "#07c160",
  aliases: ["wechat", "公众号", "微信公众号", "gzh", "mp"],
};

const YOUTUBE_META: PlatformMeta = {
  id: "youtube",
  name: "YouTube",
  color: "#dc2626",
  aliases: ["youtube", "ytb", "yt", "油管"],
};

export const PLATFORMS: readonly PlatformMeta[] = [
  BILIBILI_META,
  XHS_META,
  DOUYIN_META,
  CHANNELS_META,
  WECHAT_META,
  YOUTUBE_META,
] as const;

export const ALL_PLATFORM_IDS: readonly PlatformId[] = PLATFORMS.map(
  (item) => item.id,
);

export const PLATFORM_MAP: Readonly<Record<PlatformId, PlatformMeta>> = {
  bilibili: BILIBILI_META,
  xhs: XHS_META,
  douyin: DOUYIN_META,
  channels: CHANNELS_META,
  wechat: WECHAT_META,
  youtube: YOUTUBE_META,
};

const ALIAS_TO_ID: ReadonlyMap<string, PlatformId> = (() => {
  const map = new Map<string, PlatformId>();
  for (const meta of PLATFORMS) {
    map.set(meta.id.toLowerCase(), meta.id);
    map.set(meta.name.toLowerCase(), meta.id);
    for (const alias of meta.aliases) {
      map.set(alias.toLowerCase(), meta.id);
    }
  }
  return map;
})();

export function isPlatformId(value: string): value is PlatformId {
  return Object.prototype.hasOwnProperty.call(PLATFORM_MAP, value);
}

export function resolvePlatformId(raw: string): PlatformId | null {
  const normalized = raw.trim().toLowerCase();
  if (normalized.length === 0) {
    return null;
  }
  return ALIAS_TO_ID.get(normalized) ?? null;
}
