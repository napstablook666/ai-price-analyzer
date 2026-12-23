import { getStationCredential, isStationCredentialCurrent, updateStationAuth } from "../shared/credentials.js";
import { applyPageRenewal } from "./renewal.js";

// 注入函数必须自包含；只读写插件声明的键，不枚举页面存储。
function accessPageAuthStorage(config, expected = null, next = null) {
  const stores = [localStorage, sessionStorage];
  const find = (key, paths = []) => {
    if (!key) return null;
    for (const storage of stores) {
      const raw = storage.getItem(key);
      if (!raw) continue;
      if (!paths.length) return { storage, key, path: "", value: raw };
      let payload;
      try { payload = JSON.parse(raw); } catch { continue; }
      for (const path of paths) {
        const value = path.split(".").reduce((current, part) => current?.[part], payload);
        if (typeof value === "string" && value.trim()) return { storage, key, path, value };
      }
    }
    return null;
  };
  const token = find(config.storageKey, config.storagePaths || []);
  const refresh = config.refresh;
  const refreshToken = refresh.refreshTokenPath
    ? find(config.storageKey, [refresh.refreshTokenPath])
    : find(refresh.refreshTokenStorageKey);
  const expiry = find(refresh.expiresAtStorageKey);
  const current = { token: token?.value || "", refreshToken: refreshToken?.value || "", expiresAt: Number(expiry?.value) || null };
  if (!next) return current;
  if (!token || !refreshToken || current.token !== expected.token || current.refreshToken !== expected.refreshToken) return false;
  const write = (entry, value) => {
    if (!entry.path) return entry.storage.setItem(entry.key, value);
    const payload = JSON.parse(entry.storage.getItem(entry.key));
    const parts = entry.path.split(".");
    const parent = parts.slice(0, -1).reduce((object, part) => object[part], payload);
    parent[parts.at(-1)] = value;
    entry.storage.setItem(entry.key, JSON.stringify(payload));
  };
  write(token, next.token);
  write(refreshToken, next.refreshToken);
  if (refresh.expiresAtStorageKey && Number(next.expiresAt) > 0) {
    (expiry?.storage || token.storage).setItem(refresh.expiresAtStorageKey, String(next.expiresAt));
  }
  return true;
}

// 页面与凭据仓各自都可能先续期。pageRefreshToken 记住上次同步的页面版本，
// 关页期间无头轮换多次后，仍能认出旧页面存储，避免把旧 refresh token 写回仓。
export async function syncStationPageAuth(station, pageAuth, deps = {}) {
  if (pageAuth?.source !== "localStorage" || !pageAuth.refresh || pageAuth.refresh.cookieOnly) return false;
  const chromeApi = deps.chrome || globalThis.chrome;
  const readCredential = deps.getCredential || getStationCredential;
  const saveAuth = deps.updateAuth || updateStationAuth;
  const stored = deps.credential || await readCredential(station.id, chromeApi);
  if (!isStationCredentialCurrent(station.id, stored, chromeApi)) return false;
  const origin = new URL(station.baseUrl).origin;
  const tabs = await chromeApi.tabs.query({ url: `${origin}/*` });
  const tab = tabs.filter(row => row.id !== undefined && new URL(row.url).origin === origin)
    .sort((left, right) => Number(right.active) - Number(left.active))[0];
  if (!tab) return false;
  const target = { tabId: tab.id };
  // 标签页可以在两次注入之间关闭；只捕获注入失败，不吞凭据仓的写入错误。
  const execute = async args => {
    try {
      const [result] = await chromeApi.scripting.executeScript({ target, world: "ISOLATED", func: accessPageAuthStorage, args });
      return result?.result ?? null;
    } catch {
      return null;
    }
  };
  const observed = await execute([pageAuth]);
  if (!observed?.refreshToken) return false;
  if (!isStationCredentialCurrent(station.id, stored, chromeApi)) return false;
  if (stored.refreshToken && observed.refreshToken === stored.pageRefreshToken && observed.refreshToken !== stored.refreshToken) {
    if (!stored.token || !await execute([pageAuth, observed, { token: stored.token, refreshToken: stored.refreshToken, expiresAt: stored.expiresAt }])) return false;
    return Boolean(await saveAuth(station.id, { pageRefreshToken: stored.refreshToken }, chromeApi, stored));
  }
  if (observed.token === stored.token && observed.refreshToken === stored.refreshToken) {
    if (stored.pageRefreshToken === observed.refreshToken) return false;
    return Boolean(await saveAuth(station.id, { pageRefreshToken: observed.refreshToken }, chromeApi, stored));
  }
  return Boolean(await applyPageRenewal({ stationId: station.id, accessToken: observed.token, refreshToken: observed.refreshToken, expiresAt: observed.expiresAt }, { ...deps, chrome: chromeApi, credential: stored }));
}
