/* eslint-disable @typescript-eslint/no-explicit-any, no-console */

import { getStorage } from '@/lib/db';

import { AdminConfig } from './admin.types';
import { getDefaultPlaybackSaveInterval } from './playback-settings';
import runtimeConfig from './runtime';

export interface ApiSite {
  key: string;
  api: string;
  name: string;
  detail?: string;
}

interface ConfigFileStruct {
  cache_time?: number;
  api_site: {
    [key: string]: ApiSite;
  };
  custom_category?: {
    name?: string;
    type: 'movie' | 'tv';
    query: string;
  }[];
}

export const API_CONFIG = {
  search: {
    path: '?ac=videolist&wd=',
    pagePath: '?ac=videolist&wd={query}&pg={page}',
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      Accept: 'application/json',
    },
  },
  detail: {
    path: '?ac=videolist&ids=',
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      Accept: 'application/json',
    },
  },
};

const DEFAULT_ANNOUNCEMENT =
  '本网站仅提供影视信息搜索服务，所有内容均来自第三方网站。本站不存储任何视频资源，不对任何内容的准确性、合法性、完整性负责。';

// 当前生效的 config.json 内容
let fileConfig: ConfigFileStruct = {} as ConfigFileStruct;
// 本地存储模式的进程内缓存；数据库模式每次实时读取，保证多实例下配置一致
let cachedConfig: AdminConfig | null = null;

function getStorageType(): string {
  return process.env.NEXT_PUBLIC_STORAGE_TYPE || 'localstorage';
}

/**
 * 读取 config.json：
 * - Docker 部署支持运行时挂载（不参与编译）
 * - 其他部署使用构建时生成的 runtime 配置
 */
function loadFileConfig(): ConfigFileStruct {
  if (process.env.DOCKER_ENV === 'true') {
    try {
      // eslint-disable-next-line @typescript-eslint/no-implied-eval
      const _require = eval('require') as NodeJS.Require;
      const fs = _require('fs') as typeof import('fs');
      const path = _require('path') as typeof import('path');
      const raw = fs.readFileSync(
        path.join(process.cwd(), 'config.json'),
        'utf-8'
      );
      console.log('load dynamic config success');
      return JSON.parse(raw) as ConfigFileStruct;
    } catch (e) {
      console.error('读取 config.json 失败:', e);
      return {} as ConfigFileStruct;
    }
  }
  return runtimeConfig as unknown as ConfigFileStruct;
}

function buildSiteConfig(configFile: ConfigFileStruct) {
  return {
    SiteName:
      process.env.NEXT_PUBLIC_SITE_NAME || process.env.SITE_NAME || 'Moontv-Max',
    Announcement: process.env.ANNOUNCEMENT || DEFAULT_ANNOUNCEMENT,
    SearchDownstreamMaxPage:
      Number(process.env.NEXT_PUBLIC_SEARCH_MAX_PAGE) || 5,
    SiteInterfaceCacheTime: configFile.cache_time || 7200,
    DoubanProxyType: process.env.NEXT_PUBLIC_DOUBAN_PROXY_TYPE || 'direct',
    DoubanProxy: process.env.NEXT_PUBLIC_DOUBAN_PROXY || '',
    DoubanImageProxyType:
      process.env.NEXT_PUBLIC_DOUBAN_IMAGE_PROXY_TYPE || 'direct',
    DoubanImageProxy: process.env.NEXT_PUBLIC_DOUBAN_IMAGE_PROXY || '',
    BangumiProxy: process.env.NEXT_PUBLIC_BANGUMI_PROXY || '',
    BangumiImageProxy: process.env.NEXT_PUBLIC_BANGUMI_IMAGE_PROXY || '',
    DisableYellowFilter:
      process.env.NEXT_PUBLIC_DISABLE_YELLOW_FILTER === 'true',
    DanmakuApiBaseUrl: process.env.NEXT_PUBLIC_DANMU_API_BASE_URL || '',
    PlaybackSaveInterval:
      Number(process.env.NEXT_PUBLIC_PLAYBACK_SAVE_INTERVAL) ||
      getDefaultPlaybackSaveInterval(getStorageType()),
  };
}

/**
 * 站长自检：站长必须是 owner，其他用户不允许是 owner；用户按用户名去重
 */
function syncOwner(users: AdminConfig['UserConfig']['Users']) {
  const owner = process.env.USERNAME;
  const seen = new Set<string>();
  const valid = users.filter((user) => {
    if (!user || typeof user.username !== 'string') {
      return false;
    }
    if (seen.has(user.username)) {
      return false;
    }
    seen.add(user.username);
    return true;
  });

  if (!owner) {
    return valid;
  }

  valid.forEach((user) => {
    if (user.role === 'owner' && user.username !== owner) {
      user.role = 'user';
    }
  });

  const ownerEntry = valid.find((user) => user.username === owner);
  if (ownerEntry) {
    ownerEntry.role = 'owner';
  } else {
    valid.unshift({ username: owner, role: 'owner' });
  }

  return valid;
}

/**
 * 统一补全/纠正管理员配置：结构、环境变量兜底、站长权限、去重、缓存时间同步
 */
function normalizeAdminConfig(adminConfig: AdminConfig): AdminConfig {
  adminConfig.ConfigFile =
    typeof adminConfig.ConfigFile === 'string' ? adminConfig.ConfigFile : '{}';

  let configFile: ConfigFileStruct;
  try {
    configFile = JSON.parse(adminConfig.ConfigFile) as ConfigFileStruct;
  } catch (e) {
    console.error('解析配置文件失败:', e);
    configFile = {} as ConfigFileStruct;
  }

  // 站点配置：数据库优先，环境变量仅在缺省时兜底
  const site = (adminConfig.SiteConfig || {}) as AdminConfig['SiteConfig'];
  adminConfig.SiteConfig = site;
  site.SiteName =
    site.SiteName ||
    process.env.NEXT_PUBLIC_SITE_NAME ||
    process.env.SITE_NAME ||
    'Moontv-Max';
  site.Announcement = site.Announcement || process.env.ANNOUNCEMENT || DEFAULT_ANNOUNCEMENT;
  site.SearchDownstreamMaxPage =
    Number(site.SearchDownstreamMaxPage) || Number(process.env.NEXT_PUBLIC_SEARCH_MAX_PAGE) || 5;
  site.SiteInterfaceCacheTime =
    Number(site.SiteInterfaceCacheTime) || configFile.cache_time || 7200;
  site.DoubanProxyType =
    site.DoubanProxyType || process.env.NEXT_PUBLIC_DOUBAN_PROXY_TYPE || 'direct';
  site.DoubanProxy = site.DoubanProxy || process.env.NEXT_PUBLIC_DOUBAN_PROXY || '';
  site.DoubanImageProxyType =
    site.DoubanImageProxyType ||
    process.env.NEXT_PUBLIC_DOUBAN_IMAGE_PROXY_TYPE ||
    'direct';
  site.DoubanImageProxy =
    site.DoubanImageProxy || process.env.NEXT_PUBLIC_DOUBAN_IMAGE_PROXY || '';
  site.BangumiProxy = site.BangumiProxy || process.env.NEXT_PUBLIC_BANGUMI_PROXY || '';
  site.BangumiImageProxy =
    site.BangumiImageProxy || process.env.NEXT_PUBLIC_BANGUMI_IMAGE_PROXY || '';
  site.DisableYellowFilter =
    typeof site.DisableYellowFilter === 'boolean'
      ? site.DisableYellowFilter
      : process.env.NEXT_PUBLIC_DISABLE_YELLOW_FILTER === 'true';
  site.DanmakuApiBaseUrl =
    site.DanmakuApiBaseUrl || process.env.NEXT_PUBLIC_DANMU_API_BASE_URL || '';
  site.PlaybackSaveInterval =
    typeof site.PlaybackSaveInterval === 'number' && site.PlaybackSaveInterval > 0
      ? site.PlaybackSaveInterval
      : Number(process.env.NEXT_PUBLIC_PLAYBACK_SAVE_INTERVAL) ||
        getDefaultPlaybackSaveInterval(getStorageType());

  // 用户配置
  if (!adminConfig.UserConfig || typeof adminConfig.UserConfig !== 'object') {
    adminConfig.UserConfig = { AllowRegister: false, Users: [] };
  }
  if (!Array.isArray(adminConfig.UserConfig.Users)) {
    adminConfig.UserConfig.Users = [];
  }
  if (typeof adminConfig.UserConfig.AllowRegister !== 'boolean') {
    adminConfig.UserConfig.AllowRegister =
      process.env.NEXT_PUBLIC_ENABLE_REGISTER === 'true';
  }
  if (!Array.isArray(adminConfig.UserConfig.Groups)) {
    adminConfig.UserConfig.Groups = [];
  }
  adminConfig.UserConfig.Users = syncOwner(adminConfig.UserConfig.Users);

  // 视频源：以数据库为唯一事实来源，仅在字段缺失时用配置文件做一次性初始化。
  // 不能每次请求都合并 api_site，否则已删除的源会被重新加回来。
  if (!Array.isArray(adminConfig.SourceConfig)) {
    adminConfig.SourceConfig = Object.entries(configFile.api_site || {}).map(
      ([key, source]) => ({
        key,
        name: source.name,
        api: source.api,
        detail: source.detail,
        from: 'config' as const,
        disabled: false,
      })
    );
  }
  const seenSourceKeys = new Set<string>();
  adminConfig.SourceConfig = adminConfig.SourceConfig.filter((source) => {
    if (!source || !source.key || seenSourceKeys.has(source.key)) {
      return false;
    }
    seenSourceKeys.add(source.key);
    return true;
  });

  // 自定义分类：config.json 中的分类覆盖同名项，其余保持数据库中的状态
  const customCategories = configFile.custom_category || [];
  const categoryMap = new Map(
    (Array.isArray(adminConfig.CustomCategories)
      ? adminConfig.CustomCategories
      : []
    ).map((category) => [category.query + category.type, category])
  );

  customCategories.forEach((category) => {
    const key = category.query + category.type;
    const existing = categoryMap.get(key);
    if (existing) {
      if (existing.from === 'config') {
        existing.name = category.name;
        existing.type = category.type;
        existing.query = category.query;
        existing.disabled = false;
      }
    } else {
      categoryMap.set(key, {
        name: category.name,
        type: category.type,
        query: category.query,
        from: 'config',
        disabled: false,
      });
    }
  });

  const configCategoryKeys = new Set(
    customCategories.map((category) => category.query + category.type)
  );
  categoryMap.forEach((category, key) => {
    if (!configCategoryKeys.has(key)) {
      category.from = 'custom';
    }
  });
  adminConfig.CustomCategories = Array.from(categoryMap.values());

  // cache_time 与站点缓存时间保持同步
  if (configFile.cache_time !== undefined) {
    site.SiteInterfaceCacheTime = configFile.cache_time;
  }

  return adminConfig;
}

/**
 * 生成一份默认管理员配置（配置文件中的源/分类一次性导入）
 */
function createAdminConfig(options: {
  users: AdminConfig['UserConfig']['Users'];
  sourceFrom: 'config' | 'custom';
}): AdminConfig {
  const config = {
    ConfigFile: JSON.stringify(fileConfig),
    SiteConfig: buildSiteConfig(fileConfig),
    UserConfig: {
      AllowRegister: process.env.NEXT_PUBLIC_ENABLE_REGISTER === 'true',
      Users: options.users,
      Groups: [],
    },
    SourceConfig: Object.entries(fileConfig.api_site || {}).map(
      ([key, source]) => ({
        key,
        name: source.name,
        api: source.api,
        detail: source.detail,
        from: options.sourceFrom,
        disabled: false,
      })
    ),
    CustomCategories: (fileConfig.custom_category || []).map((category) => ({
      name: category.name,
      type: category.type,
      query: category.query,
      from: 'config' as const,
      disabled: false,
    })),
  } as AdminConfig;

  return normalizeAdminConfig(config);
}

async function getStorageUserNames(): Promise<string[]> {
  const storage = getStorage();
  if (!storage || typeof (storage as any).getAllUsers !== 'function') {
    return [];
  }
  try {
    return (await (storage as any).getAllUsers()) || [];
  } catch (e) {
    console.error('获取用户列表失败:', e);
    return [];
  }
}

async function persistAdminConfig(adminConfig: AdminConfig): Promise<void> {
  const storage = getStorage();
  if (storage && typeof (storage as any).setAdminConfig === 'function') {
    await (storage as any).setAdminConfig(adminConfig);
  }
}

/**
 * 首次初始化：
 * - localstorage：直接用 config.json + 环境变量在内存中构建
 * - 数据库模式：库中没有配置时创建默认配置并回写
 */
async function initConfig(): Promise<void> {
  if (cachedConfig) {
    return;
  }

  fileConfig = loadFileConfig();

  const storageType = getStorageType();
  if (storageType === 'localstorage') {
    cachedConfig = createAdminConfig({ users: [], sourceFrom: 'custom' });
    return;
  }

  // 可能在并发请求中被其他实例抢先写入，读取一次避免覆盖
  const storage = getStorage();
  let existing: AdminConfig | null = null;
  if (storage && typeof (storage as any).getAdminConfig === 'function') {
    try {
      existing = await (storage as any).getAdminConfig();
    } catch (e) {
      console.error('读取管理员配置失败:', e);
    }
  }
  if (existing) {
    cachedConfig = normalizeAdminConfig(existing);
    return;
  }

  const userNames = await getStorageUserNames();
  const adminConfig = createAdminConfig({
    users: userNames.map((username) => ({ username, role: 'user' as const })),
    sourceFrom: 'config',
  });

  try {
    await persistAdminConfig(adminConfig);
  } catch (e) {
    console.error('写入默认管理员配置失败:', e);
  }
  cachedConfig = adminConfig;
}

export async function getConfig(): Promise<AdminConfig> {
  const storageType = getStorageType();
  if (storageType === 'localstorage') {
    await initConfig();
    return cachedConfig as AdminConfig;
  }

  const storage = getStorage();
  let adminConfig: AdminConfig | null = null;
  if (storage && typeof (storage as any).getAdminConfig === 'function') {
    try {
      adminConfig = await (storage as any).getAdminConfig();
    } catch (e) {
      console.error('读取管理员配置失败:', e);
    }
  }

  if (adminConfig) {
    return normalizeAdminConfig(adminConfig);
  }

  await initConfig();
  return cachedConfig as AdminConfig;
}

/**
 * 持久化前自检：补全结构、修正站长权限并去重
 */
export function configSelfCheck(adminConfig: AdminConfig): AdminConfig {
  return normalizeAdminConfig(adminConfig);
}

export async function resetConfig(): Promise<void> {
  fileConfig = loadFileConfig();

  const userNames = await getStorageUserNames();
  const adminConfig = createAdminConfig({
    users: userNames.map((username) => ({ username, role: 'user' as const })),
    sourceFrom: 'config',
  });

  await persistAdminConfig(adminConfig);
  cachedConfig = adminConfig;
}

export async function getCacheTime(): Promise<number> {
  const config = await getConfig();
  return config.SiteConfig.SiteInterfaceCacheTime || 7200;
}

export async function getAvailableApiSites(username?: string): Promise<ApiSite[]> {
  const config = await getConfig();
  const all = config.SourceConfig.filter((source) => !source.disabled);
  const toApiSite = (source: AdminConfig['SourceConfig'][number]): ApiSite => ({
    key: source.key,
    name: source.name,
    api: source.api,
    detail: source.detail,
  });

  if (!username || !config.UserConfig?.Groups || config.UserConfig.Groups.length === 0) {
    return all.map(toApiSite);
  }

  const groupName = config.UserConfig.Users.find(
    (user) => user.username === username
  )?.group;
  const group = groupName
    ? config.UserConfig.Groups.find((item) => item.name === groupName)
    : undefined;
  if (!group) {
    return all.map(toApiSite);
  }

  const allowed = new Set(group.sourceKeys || []);
  return all.filter((source) => allowed.has(source.key)).map(toApiSite);
}
