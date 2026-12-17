# 项目结构

```text
travel-desk/
├── app/
│   ├── layout.tsx                     根布局、页面标题和语言
│   ├── page.tsx                       角色切换、订单与供应商视图、表单和请求
│   ├── art.tsx                        SVG 图标和目的地插图
│   ├── globals.css                    桌面和移动端样式
│   └── api/
│       ├── orders/
│       │   ├── route.ts               查询和创建订单
│       │   └── [id]/[action]/route.ts 比价回填和完成跟进
│       └── suppliers/route.ts         查询和新增供应商
├── lib/
│   ├── api.ts                         pg 连接池、输入校验、角色检查、时钟及响应封装
│   ├── order-validation.ts            新增订单日期与电话共享校验（libphonenumber-js/max）
│   └── types.ts                       Role、Platform、Order、Supplier、Quote 类型
├── db/
│   ├── init.mjs                       在事务中执行初始化脚本
│   ├── schema.sql                     建表、约束、私域单号索引及供应商保护触发器
│   └── seed.sql                       可选的演示记录
├── tests/
│   ├── flow.mjs                       路由、状态冲突和数据约束测试
│   ├── orders-platform.mjs            订单平台/单号迁移、校验、生成失败与并发测试
│   ├── order-validation.mjs           日期/电话共享校验、字段错误、跨午夜与回归测试
│   ├── ui.mjs                         jsdom 组件与路由联调
│   └── database.js                    UI 测试专用 PGlite 工作线程
├── .github/workflows/ci.yml           持续集成：PR、main 与手动补跑检查
├── docs/
│   ├── API.md                         HTTP 接口与调用示例
│   ├── CI.md                          持续集成触发、版本核对与配置说明
│   └── STRUCTURE.md                   本文
├── .env.example                       数据库连接配置模板
├── package.json                       依赖和命令
├── package-lock.json                  依赖锁文件
├── tsconfig.json                      TypeScript 编译配置
└── README.md                          启动步骤和演示流程
```

## 数据如何流转

1. 首页加载、切换角色和手动刷新时并行查询两张表。客户端按状态和搜索词过滤。新增和回填成功后使用接口返回的记录更新列表。
2. 计调比价弹窗读取供应商库。每次询价的金额归属具体订单，保存在 orders.quotes 的 JSONB 数组中。orders.selected 通过外键引用 suppliers.id。供应商库不保存订单价格。
3. 服务端验证所有报价 ID 及最终选择。一次带当前状态条件的 UPDATE 写入比价结果或跟进反馈，并同时推进状态。并发请求中只有第一个符合状态的更新可以生效。
4. 新增订单在同一事务边界内按平台、平台订单号、出发日期、电话及其余原字段顺序校验；日期按北京时间自然日要求严格晚于当天，电话通过 `libphonenumber-js/max` 完整号段校验并保留去首尾空格后的原文本，供应商仍用原电话校验。全部通过后，私域在 INSERT 前生成一次 `SY-` 加小写 UUIDv4，并与原字段同条 INSERT 落库，唯一索引碰撞返回 500 且零新增。历史订单的 platform 和 platform_order_no 保持 NULL。
5. suppliers 使用数据库触发器阻止 UPDATE、DELETE 和 TRUNCATE。订单详情按 ID 关联只读资料。数据库初始化需要建表、函数和触发器权限；`db/init.mjs` 在事务内执行可重复迁移，失败回滚。

## 测试范围

测试直接调用 Next.js 路由函数，以内存 PostgreSQL 实例替代连接池查询。页面测试将 fetch 转发给这些函数，并模拟原生对话框打开与关闭。覆盖实际 SQL 和表单交互，未覆盖网络传输、真实浏览器布局或外部 PostgreSQL 的连接配置。

## 后续扩展

接入真实业务前，建议由服务端会话确定用户、角色和租户，对查询与写入同时做数据范围校验。需要支持多轮询价时，可将报价独立成表并记录询价批次与操作人。
