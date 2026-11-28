// 仓库补丁通道：远端 plugins.json 能改「数据」，改不了「行为」。
//
// 站点调价、换档位、加别名这类变化不值得发一次版，但也不能让远端 JSON 决定
// 请求打到哪、报文怎么解。所以只放行 preset / modelAliases / priceMap 三类；
// 白名单与禁改字段都定义在 declarative-plugin.js，索引解析和补丁应用共用一份。
import {
  FORBIDDEN_PATCH_FIELDS,
  PATCHABLE_PATCH_FIELDS,
  comparePluginVersions,
  normalizeAliases,
  normalizePreset,
  normalizePriceMap
} from "./declarative-plugin.js";

// 单条补丁上限，与 priceMap 现有的 8000 字节对齐：一次补丁不该是一次发版。
export const PATCH_MAX_BYTES = 8000;

const PATCHABLE_FIELDS = PATCHABLE_PATCH_FIELDS;
const FORBIDDEN_FIELDS = FORBIDDEN_PATCH_FIELDS;

function byteLength(value) {
  return new TextEncoder().encode(value).length;
}

// 从仓库索引里挑出内置插件的数据补丁。仓库自带的声明式插件（needsCode: false）
// 走 syncSpecSitePlugins 整体注册，不经过这里。
export function buildPluginPatches(entries = [], { bundledVersion = "" } = {}) {
  const patches = new Map();
  const rejected = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    const id = String(entry?.id || "");
    if (!id || entry.needsCode !== true) continue;
    const raw = entry.patch && typeof entry.patch === "object" ? entry.patch : null;
    if (!raw) continue;

    const forbidden = FORBIDDEN_FIELDS.filter(field => raw[field] !== undefined);
    if (forbidden.length) {
      rejected.push({ id, reason: `补丁不能改变采集行为：${forbidden.join("、")}` });
      continue;
    }
    const size = byteLength(JSON.stringify(raw));
    if (size > PATCH_MAX_BYTES) {
      rejected.push({ id, reason: `补丁过大（${size} 字节，上限 ${PATCH_MAX_BYTES}）` });
      continue;
    }
    // 版本不涨就不重放补丁：同一份数据反复套在不该覆盖的内置值上没有意义，
    // 也让人分不清补丁到底生效过没有。
    if (comparePluginVersions(entry.version, bundledVersion) <= 0) {
      rejected.push({ id, reason: `补丁版本 ${entry.version || "未填"} 没有高于内置版本 ${bundledVersion || "未知"}，不生效` });
      continue;
    }
    try {
      const patch = {
        version: String(entry.version || ""),
        ...(raw.preset !== undefined ? { preset: normalizePreset(raw.preset) } : {}),
        ...(raw.modelAliases !== undefined ? { modelAliases: normalizeAliases(raw.modelAliases) } : {}),
        ...(raw.priceMap !== undefined ? { priceMap: normalizePriceMap(raw.priceMap, id) } : {})
      };
      patches.set(id, patch);
    } catch (error) {
      rejected.push({ id, reason: error?.message || String(error) });
    }
  }
  return { patches, rejected };
}

// 返回新对象，不改传入的 sitePlugin：插件对象是模块导出，就地改会影响
// 同一份模块在别处的复用。
export function applyPluginPatch(sitePlugin, patch) {
  if (!sitePlugin || !patch) return sitePlugin;
  const next = { ...sitePlugin };
  if (patch.preset) next.preset = { ...(sitePlugin.preset || {}), ...patch.preset };
  if (patch.modelAliases) next.modelAliases = patch.modelAliases.slice();
  if (patch.priceMap) next.priceMap = patch.priceMap;
  return next;
}
