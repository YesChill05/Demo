# 行舟 · 旅游协作台

Next.js App Router + TypeScript + PostgreSQL。使用原生 pg 连接池和参数化 SQL。

## 在本机启动

使用 Node.js 24、npm 和运行中的 PostgreSQL 17。以下命令假定当前用户能在本地建库，且 5432 端口可用。Homebrew 安装的 PostgreSQL 17 可通过 `brew services start postgresql@17` 启动。

```sh
cd ~/travel-desk
npm ci
createdb travel_desk
cp .env.example .env.local
npm run db:init -- --seed
npm run dev
```

打开 [本地工作台](http://localhost:3000)。若数据库要求密码，请在初始化前编辑 .env.local，将 DATABASE_URL 设为 `postgresql://用户名:密码@localhost:5432/travel_desk`，特殊字符需 URL 编码。已有数据库可跳过 createdb，请使用单独的演示库。如需空库，执行 `npm run db:init`。种子数据包含五家供应商及七张订单，重复执行时按名称跳过已有供应商，仅在订单表为空时插入示例订单。

## 三分钟演示

1. 以销售身份点击「新增订单」，输入客户资料、目的地、日期、人数、天数、整团预算和需求。提交后订单显示为「待计调」。
2. 点击右上角「计调」。可在「供应商库」添加供应商，保存前请核对信息。回到「订单管理」，点击首行「比价回填」。
3. 根据服务地区和联系方式线下询价。填写至少三家整团报价，勾选一家，可填写包含项目和选择原因。点击「确认回填」。
4. 切回「销售」，打开「跟进客户」，查看比价结果和选中方案。与客户沟通后记录结果，点击「完成跟进」。已完成表示本轮沟通已结束，不代表成交。
5. 在状态卡片间切换筛选，或按订单号、客户、电话和目的地搜索。多窗口演示时用列表的刷新按钮同步。

## 验证与边界

- `npm test` 运行接口和模拟页面测试。测试使用 PGlite 内存实例，数据库无需另行启动，测试数据不会写入业务库。
- `npm run build` 生成生产构建，之后可用 `npm start` 启动。
- GitHub Actions 对面向 main 的 PR 运行同名检查 `ci`，依次执行依赖安装、格式检查、类型检查、测试和构建；合入 main 与手动补跑分别使用 `ci-main`、`ci-manual`。触发、提交版本核对和放行条件见 [CI 说明](docs/CI.md)。
- 角色按钮和 X-Role 请求头用于演示。接口未实现登录、租户隔离和真实授权，两种角色均可读取全部订单和供应商资料。请仅在本地使用虚构数据。
- 询价由计调手动完成，系统未接入外部供应商网站或消息推送。

[接口文档](docs/API.md) · [项目结构](docs/STRUCTURE.md)

## 无法连接时的快捷入口

- Mac 双击「启动行舟.command」或在项目目录运行 `bash 启动行舟.command`。脚本使用独立的 PostgreSQL 17 实例，数据位于 ~/Library/Application Support/TravelDeskDemo/pg17，仅通过本地 Unix 套接字连接。它覆盖本次进程的 DATABASE_URL，不读取手动配置的业务库。启动后自动打开可用端口，请保持终端开启，用 Ctrl+C 停止。
- 双击「行舟离线版.html」可直接体验，不需要启动服务。数据由当前浏览器的本地存储保存，禁用存储时仅在当前页面有效，和 PostgreSQL 不同步。执行 `npm run offline` 可重新生成，再用 `node scripts/check-offline.mjs` 检查。
