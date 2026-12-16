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

成功时响应为 `{"data": ...}`，失败时为 `{"error":"错误说明"}`。路径中的 id 为正整数数据库主键，例如页面 XZ00008 对应 8。所有金额为人民币整团总额，使用正整数元，最大 2147483647。时间戳为 ISO 8601，出发日期为日历日期。除 `platform` 必须精确匹配选项外，文本字段去除首尾空白。

## 请求字段

| 操作       | 必填                                                                                                                                                 | 选填                    |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| 新增订单   | customer 客户姓名 ≤50 字、phone 电话、destination 目的地 ≤80 字、departure 有效日期 YYYY-MM-DD、days 整数 1–365、travelers 整数 1–10000、budget 预算、platform 平台标识（飞猪、携程、私域之一） | needs 客户需求 ≤500 字；platform_order_no 平台订单号（仅飞猪、携程必填，私域必须省略） |
| 新增供应商 | name 唯一名称 ≤80 字、region 服务地区 ≤80 字、contact 联系人 ≤30 字、phone 电话                                                                      | notes 服务说明 ≤500 字  |
| 比价回填   | quotes 数组，每项含 supplierId 正整数和 price 报价，以及顶层 selected 选中供应商的整数 ID                                                            | remark 计调说明 ≤500 字 |
| 完成跟进   | feedback 非空沟通结果 ≤500 字                                                                                                                        | 无                      |

电话使用字符串，可带前导 +，其后允许 6–24 位数字、空格或短横线，至少包含六位数字。报价至少三条，供应商须存在且互不重复，selected 必须属于已报价供应商。允许选择非最低价。供应商仅支持新增、查询，没有修改或删除接口。

新增订单先校验销售角色与 JSON 对象，再优先校验 `platform`，仅接受精确字符串「飞猪」「携程」「私域」；缺失或非法返回 400「请选择平台」。飞猪、携程必须提供字符串 `platform_order_no`，仅去除首尾空白，保留前导零、大小写和内部字符；缺失、非字符串、含 U+0000、空串或纯空白返回 400「请填写平台订单号」。私域必须省略 `platform_order_no` 键，显式传入任何值（含 `null`、空串）均返回 400「私域平台订单号由系统生成」。以上输入错误均不写入记录。私域在全部字段校验通过后才由服务端生成 `SY-` 加规范小写 UUIDv4（含连字符共 39 字符）并写入；生成抛错、格式无效或命中私域唯一索引 `orders_private_no_uq` 时返回 500「私域平台订单号生成失败」，不新增记录。`platform_order_no` 是平台单号，不是界面显示的内部编号 `XZ00001`；外部平台同号查重由 HIND-36 处理。

## 调用示例

以下示例假定已在空库导入种子数据，三家供应商 ID 为 1、2、3。请以列表和新增订单实际返回的 ID 为准。

```sh
base=http://localhost:3000/api
curl "$base/suppliers"
curl -X POST "$base/suppliers" -H 'X-Role: ops' -H 'Content-Type: application/json' \
  -d '{"name":"青禾旅行","region":"江苏","contact":"何经理","phone":"13800000088","notes":"可安排包车"}'

curl -X POST "$base/orders" -H 'X-Role: sales' -H 'Content-Type: application/json' \
  -d '{"customer":"陈女士","phone":"13900000088","destination":"云南 · 大理","departure":"2027-06-01","days":3,"travelers":2,"budget":8000,"needs":"湖景房","platform":"飞猪","platform_order_no":"0012"}'

id=8
curl -X POST "$base/orders/$id/assign" -H 'X-Role: ops' -H 'Content-Type: application/json' \
  -d '{"quotes":[{"supplierId":1,"price":6100},{"supplierId":2,"price":6200},{"supplierId":3,"price":6400}],"selected":2,"remark":"含接送机，保证湖景房"}'

curl -X POST "$base/orders/$id/complete" -H 'X-Role: sales' -H 'Content-Type: application/json' \
  -d '{"feedback":"客户同意方案，已确认行程"}'
curl "$base/orders"
```

私域新增不传 `platform_order_no`：

```sh
curl -X POST "$base/orders" -H 'X-Role: sales' -H 'Content-Type: application/json' \
  -d '{"customer":"陈女士","phone":"13900000088","destination":"云南 · 大理","departure":"2027-06-01","days":3,"travelers":2,"budget":8000,"needs":"湖景房","platform":"私域"}'
```

## 响应字段与状态

供应商记录包含新增请求的全部字段，并附加 id 和 created_at。订单记录包含录单、比价、跟进字段以及 id、status、created_at、quoted_at、completed_at。新订单的 `platform` 为「飞猪」「携程」或「私域」；飞猪、携程的 `platform_order_no` 为去除首尾空白后的字符串，私域为由服务端生成的唯一 `SY-` 编号。迁移前的历史订单缺少这两项时为 null，界面逐项显示“—”。未填写的 needs 和 notes 默认为空字符串。新订单的 quotes、selected、remark、feedback 和后两个时间戳为 null。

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
    "platform_order_no": "0012",
    "platform": "飞猪",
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
| 400         | JSON、字段格式、平台选项、平台单号或平台标识、供应商或报价不符合要求 |
| 403         | 写入角色缺失或错误                                  |
| 404         | 订单不存在或未知操作                                |
| 405         | 路由不支持该方法，由 Next.js 返回，可能无 JSON 正文 |
| 409         | 供应商重名、订单状态冲突或重复提交                  |
| 500         | 数据库或其他服务异常，或私域平台订单号生成失败      |
