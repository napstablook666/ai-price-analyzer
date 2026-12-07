import { SITE_PLUGIN_CATALOG } from "../src/site-plugins/catalog.js";
import { authCapabilitiesForProvider } from "../src/core/auth-capabilities.js";

const rows = [];
for (const entry of SITE_PLUGIN_CATALOG) {
  const capabilities = authCapabilitiesForProvider(entry.load().sitePlugin);
  for (const scope of ["price", "recharge"]) {
    const capability = capabilities[scope];
    if (!capability || capability.kind === "public") continue;
    rows.push({ id: entry.id, mode: entry.mode, scope: scope === "price" ? "模型价格" : "充值方案", ...capability });
  }
}
rows.sort((a, b) => a.mode.localeCompare(b.mode) || a.id.localeCompare(b.id));
console.log(`合计 ${new Set(rows.map(row => row.id)).size} 个站点，${rows.length} 个认证用途`);
for (const row of rows) console.log(`| \`${row.id}\` | \`${row.mode}\` | ${row.scope} | ${row.label} | ${row.reason || row.renewalKind} |`);
if (rows.some(row => row.declarationMissing)) {
  console.error("页面认证缺少 sessionReuse 说明");
  process.exitCode = 1;
}
