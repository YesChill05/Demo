# 接口文档

默认地址为 `http://localhost:3000`。POST 使用 JSON 请求体，要求 `Content-Type: application/json` 及表中对应的 `X-Role`。这是客户端声明的演示角色，不能作为身份凭证。GET 无需角色头。所有列表按 id 降序返回全部记录，界面在本地搜索和筛选。

| 方法 | 路径                      | 角色  | 成功响应的 data   |
| ---- | ------------------------- | ----- | ----------------- |
| GET  | /api/orders               | 任意  | 200，订单数组     |
| POST | /api/orders               | sales | 201，新订单       |
| POST | /api/orders/{id}/assign   | ops   | 200，已回填的订单 |
| POST | /api/orders/{id}/complete | sales | 200，已完成的订单 |
| GET  | /api/suppliers            | 任意  | 200，供应商数组   |
| POST | /api/suppliers            | ops   | 201，新供应商     |

成功时响应为 `{"data": ...}`，失败时为 `{"error":"错误说明"}`；新增订单的字段校验失败可附加 `field`（`departure` 或 `phone`）。路径中的 id 为正整数数据库主键，例如页面 XZ00008 对应 8。所有金额为人民币整团总额，使用正整数元，最大 2147483647。时间戳为 ISO 8601，出发日期为日历日期。文本自动去除首尾空白。

## 请求字段

| 操作       | 必填                                                                                                                                                 | 选填                    |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| 新增订单   | platform 平台（仅「飞猪」「携程」「私域」）、customer 客户姓名 ≤50 字、phone 新增订单联系电话、destination 目的地 ≤80 字、departure 北京时间明天的有效日期 YYYY-MM-DD、days 整数 1–365、travelers 整数 1–10000、budget 预算 | needs 客户需求 ≤500 字；platform_order_no 在飞猪、携程时必填，私域必须省略 |
| 新增供应商 | name 唯一名称 ≤80 字、region 服务地区 ≤80 字、contact 联系人 ≤30 字、phone 电话                                                                      | notes 服务说明 ≤500 字  |
| 比价回填   | quotes 数组，每项含 supplierId 正整数和 price 报价，以及顶层 selected 选中供应商的整数 ID                                                            | remark 计调说明 ≤500 字 |
| 完成跟进   | feedback 非空沟通结果 ≤500 字                                                                                                                        | 无                      |

新增订单先校验 `X-Role: sales`（否则 403），再按 `platform`、`platform_order_no`、`departure`、`phone`、`customer`、`destination`、`days`、`travelers`、`budget`、`needs` 的顺序校验；全部通过后才生成私域号并写入，失败返回 400 且零写入。`platform` 只接受精确字符串「飞猪」「携程」「私域」，缺失或非法返回 400「请选择平台」。飞猪、携程的 `platform_order_no` 必须为字符串、不含 U+0000，按 JavaScript trim 去两端空白后非空，否则统一返回 400「请填写平台订单号」；保存去掉首尾空白后的文本，保留前导零、大小写和内部字符。私域必须省略 `platform_order_no` 键，出现该键（含 null、空串）返回 400「私域平台订单号由系统生成」。私域在全部校验通过后、INSERT 前由服务端生成一次 `SY-` 加小写标准 UUIDv4（含连字符），并随原字段在同一条参数化 INSERT 中落库；生成异常、格式不合或唯一索引 `orders_private_no_uidx` 碰撞返回 500「私域平台订单号生成失败」，本次零新增且不自动重试。201 响应为 `{data: Order}`，GET 200 免角色头按 id 降序返回 `{data: Order[]}`。

订单返回字段另含 `platform`（「飞猪」「携程」「私域」或 null）和 `platform_order_no`（字符串或 null）。历史订单无平台信息时两者均为 null，界面显示「—」，不推测或补造编号。内部编号由数据库 id 格式化为 `XZ` 加左补零至少五位数字，长号不截断，不另存字段；演示角色不记作真实录单人。

新增订单 `departure` 必填字符串，去首尾空白后严格 `YYYY-MM-DD` 且年月日回读一致（拒绝自动进位）；按提交时的 `Asia/Shanghai` 公历自然日比较，须严格晚于服务端解析请求后独立取得的当天（最早北京时间明天）。跨午夜以服务端复验为准，仍以 `DATE` 存储。缺失、类型错误或非法日历日期返回 400 `{"field":"departure","error":"出发日期无效"}`；昨日、今天及更早的有效日期返回 400 `{"field":"departure","error":"出发日期最早为北京时间明天"}`。

新增订单 `phone` 必填字符串，去首尾空白后最多 25 字符，仅允许数字、ASCII 空格、短横线和可选的单个前导 `+`。校验副本去掉空格和短横线后：无 `+` 须为大陆 11 位本地号，按 CN 验证有效且类型为 `MOBILE`，禁止自动剥离隐含国家码；带 `+` 按显式国家码及对应地区验证有效号码（不限移动类型），且解析后的国际号码须与去分隔符输入完全一致，防止宽松改号。只校验格式，不联网验证归属。任一失败返回 400 `{"field":"phone","error":"联系电话格式错误"}`。数据库及 POST、GET、计调详情保留去首尾空白后的原文本，包括 `+`、国家码和内部空格/短横线。校验使用同一锁文件固定的 `libphonenumber-js@1.13.18` 的 `libphonenumber-js/max` 完整号段元数据；共享函数位于 `lib/order-validation.ts`，无数据库依赖，时间由调用端提供。

供应商接口与表单保留原电话规则：字符串去首尾空白后 ≤25 字符，可带前导 `+`，其后允许 6–24 位数字、空格或短横线，至少包含六位数字；不受新增订单电话规则影响。报价至少三条，供应商须存在且互不重复，selected 必须属于已报价供应商。允许选择非最低价。供应商仅支持新增、查询，没有修改或删除接口。

## 调用示例

以下示例假定已在空库导入种子数据，三家供应商 ID 为 1、2、3。请以列表和新增订单实际返回的 ID 为准。

```sh
base=http://localhost:3000/api
curl "$base/suppliers"
curl -X POST "$base/suppliers" -H 'X-Role: ops' -H 'Content-Type: application/json' \
  -d '{"name":"青禾旅行","region":"江苏","contact":"何经理","phone":"13800000088","notes":"可安排包车"}'

curl -X POST "$base/orders" -H 'X-Role: sales' -H 'Content-Type: application/json' \
  -d '{"platform":"飞猪","platform_order_no":"0012","customer":"陈女士","phone":"13900000088","destination":"云南 · 大理","departure":"2027-06-01","days":3,"travelers":2,"budget":8000,"needs":"湖景房"}'

id=8
curl -X POST "$base/orders/$id/assign" -H 'X-Role: ops' -H 'Content-Type: application/json' \
  -d '{"quotes":[{"supplierId":1,"price":6100},{"supplierId":2,"price":6200},{"supplierId":3,"price":6400}],"selected":2,"remark":"含接送机，保证湖景房"}'

curl -X POST "$base/orders/$id/complete" -H 'X-Role: sales' -H 'Content-Type: application/json' \
  -d '{"feedback":"客户同意方案，已确认行程"}'
curl "$base/orders"
```

## 响应字段与状态

供应商记录包含新增请求的全部字段，并附加 id 和 created_at。订单记录包含录单、平台标识、平台订单号、比价、跟进字段以及 id、status、created_at、quoted_at、completed_at。未填写的 needs 和 notes 默认为空字符串。新订单的 quotes、selected、remark、feedback 和后两个时间戳为 null。历史订单的 `platform` 和 `platform_order_no` 均为 null；私域新单返回服务端生成的 `SY-` 编号，与内部编号分开显示。

| 当前状态          | 允许的写操作                            | 写入后状态 |
| ----------------- | --------------------------------------- | ---------- |
| pending 待计调    | assign 写入报价、选择、说明和 quoted_at | quoted     |
| quoted 待销售跟进 | complete 写入反馈和 completed_at        | done       |
| done 已完成       | 无                                      | —          |

### 回填响应示例

```json
{
  "data": {
    "id": 8,
    "customer": "陈女士",
    "phone": "13900000088",
    "destination": "云南 · 大理",
    "departure": "2027-06-01",
    "days": 3,
    "travelers": 2,
    "budget": 8000,
    "needs": "湖景房",
    "platform": "飞猪",
    "platform_order_no": "0012",
    "status": "quoted",
    "quotes": [
      { "supplierId": 1, "price": 6100 },
      { "supplierId": 2, "price": 6200 },
      { "supplierId": 3, "price": 6400 }
    ],
    "selected": 2,
    "remark": "含接送机，保证湖景房",
    "feedback": null,
    "created_at": "2026-12-16T08:00:00.000Z",
    "quoted_at": "2026-12-16T08:30:00.000Z",
    "completed_at": null
  }
}
```

| HTTP 状态码 | 含义                                                |
| ----------- | --------------------------------------------------- |
| 400         | JSON、字段格式、供应商或报价不符合要求；新增订单可附 field |
| 403         | 写入角色缺失或错误                                  |
| 404         | 订单不存在或未知操作                                |
| 405         | 路由不支持该方法，由 Next.js 返回，可能无 JSON 正文 |
| 409         | 供应商重名、订单状态冲突或重复提交                  |
| 500         | 数据库或其他服务异常；含私域平台订单号生成失败或碰撞 |

## 数据库迁移与回退

`npm run db:init` 通过 `db/init.mjs` 在单个事务中执行 `db/schema.sql`；任一步失败即回滚并停止。`schema.sql` 可对空库或旧库重复执行：以 `ADD COLUMN IF NOT EXISTS` 为 `orders` 增加可空的 `platform`、`platform_order_no` text 列，无默认值、不回填；旧行保持双 NULL，新建/升级后的其他行必须双非空、平台合法、订单号非空，私域还须符合 `SY-` 加小写 UUIDv4 格式。约束名为 `orders_platform_pair_chk`、`orders_platform_valid_chk`、`orders_platform_no_nonempty_chk`、`orders_private_no_format_chk`，并建立部分唯一索引 `orders_private_no_uidx ON orders(platform_order_no) WHERE platform='私域'`。唯一冲突按约束名区分：仅 `orders_private_no_uidx` 的 23505 返回 500「私域平台订单号生成失败」，其他 23505（如供应商重名）仍返回 409「供应商已存在」。

发布顺序为先迁移、后启用新写入；迁移失败停止发布。回退时同时停用并回退前后端新建订单入口，保留新列、索引和已存编号，避免旧客户端产生无平台新单。写入失败由单条 INSERT 原子回滚，自增序列允许跳号；已提交但响应丢失不能据此推断回滚。本版仅保证私域单号唯一，通用同平台同号查重与 409 由 HIND-45 承接，响应丢失后的重提幂等由 HIND-47 承接。

## 新增订单共享校验与回退

新增订单的日期、电话共享校验在 `lib/order-validation.ts`，浏览器与服务端调用同一实现，时间由调用端提供；服务端在解析请求后通过 `orderClock` 独立取当前时刻并按 `Asia/Shanghai` 提取公历年月日。本变更无 DDL、回填或历史重验，旧单查询、回填、完成不受影响。回退时停用新增入口及直写，前后端与依赖锁（含 `libphonenumber-js` 固定版本）一起回退，保留已有订单，不恢复退回版送验，不擅自回滚 main。
