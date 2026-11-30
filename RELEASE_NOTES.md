# AI Price Analyzer v0.32.1

## 新功能

- 崇澈 API 增加 Cookie 登录态与无窗口续期，复用当前浏览器配置文件的登录凭据。
- 补齐崇澈 API 的 1～5000 元充值档位及折扣。实际到账比例仍标为未验证，不把站点配置值当作真实付款凭证。

## 修复

- 一键更新只将 `NotFoundError` 视为文件缺失，权限与读写错误会向上报出，避免把更新失败误报为成功。
- 绑定更新目录时，正确处理用户取消、权限拒绝和存储失败，并恢复按钮状态。
- 更新 ZIP 拒绝规范化后重名和仅大小写不同的路径，避免同一文件被重复覆盖。
- 清理无生产调用的旧包装接口，测试改为直接覆盖现行接口，保留报价缺失时的 `null` 与未决原因语义。

---

# AI Price Analyzer v0.32.0

## 新功能

- **fun123.ai 接入。** 模型广场接口匿名直采：19 个分组倍率 0.01–1（实付 = 官方美元价 × 倍率），长上下文档 ≤272K / >272K 两档定价，图片与视频模型按 token 计价，统一模型表补齐 gpt-image-2.5/2.6、claude-haiku-4-5、muse-spark/wonder、kimi-k2.7-code 等别名。
- **登录态自动续期多一类站点。** fun123 声明 localStorage 凭据（auth_token → Authorization: Bearer）读一次进仓，凭据仓持久保存；refresh-token 无头续期由 service worker 到期自动换新，关机重启后靠 alarm 唤醒续上，全程不开页面。插件声明续期能力的站点从 5 个变 6 个（hepingan / initapi / jiji / kelaode / all-in-one / fun123），其中 fun123 的报文字段按前端逆向声明、标「待实测」，真机续期通过后摘标注。
- **chongcheapi 接入。** 公开价格表直采 + golden 覆盖补齐（另一会话交付）。

## 修复

- fun123 插件接入时误把手写 collectPricing 当 adapter 声明，连带丢了 endpoint / paths / extras，导致采集 URL 回落错误推断、充值核验被翻成「已核验」、币种被翻成 CREDITS 兜底；已恢复标准声明并删除死代码，续期测试钉住 renewal 推导。
