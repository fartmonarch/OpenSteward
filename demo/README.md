# OpenSteward 静态演示工作台（Desktop + Mobile）

独立、免登录、零 API 成本的前端演示站点，与腾讯云真实后端物理隔离，适合部署到 **Cloudflare Pages** 或 **Vercel** 供 HR 与访客直接体验。

## 入口说明
- **桌面端**：`/`（或 `/#/chat/xiaoguan`）
- **移动端体验**：`/mobile`（或 `/mobile#/chat/xiaoguan`）— 手机真机自动全屏适配，电脑访问居中显示手机预览框。

## 本地开发与构建
```bash
npm install
npm run dev     # http://localhost:5178
npm run build   # 输出到 dist/
```

## 部署到 Cloudflare Pages（推荐）
1. 登录 Cloudflare Dashboard → **Workers & Pages → Create → Pages → Connect to Git**。
2. 选择仓库 `fartmonarch/OpenSteward`，配置构建参数：
   - **Root directory**：`demo`
   - **Build command**：`npm run build`
   - **Build output directory**：`dist`
3. 部署完成后在 **Custom domains** 绑定二级域名（如 `steward-demo.fartmonarch.xyz`）。

## 部署到 Vercel（备选）
1. 导入仓库 `fartmonarch/OpenSteward`，将 **Root Directory** 设为 `demo`。
2. Vercel 会自动识别 Vite 构建并应用 `demo/vercel.json` 的 SPA 回退规则。
