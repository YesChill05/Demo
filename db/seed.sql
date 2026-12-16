INSERT INTO suppliers(name,region,contact,phone,notes) VALUES
('云途国际旅行社','云南、西藏、四川','李经理','13800000011','精品小团 · 当地向导'),
('远山假期','全国','陈经理','13800000012','团队定制 · 商务用车'),
('漫游地接社','全国','周经理','13800000013','酒店代订 · 亲子游'),
('海风文旅','海南、福建、浙江','林经理','13800000014','海岛度假 · 团建'),
('行知旅行','全国','张经理','13800000015','研学旅行 · 企业奖励游')
ON CONFLICT(name) DO NOTHING;
DO $$
BEGIN
IF NOT EXISTS (SELECT 1 FROM orders) THEN
INSERT INTO orders(customer,phone,destination,departure,days,travelers,budget,needs) VALUES
('吴先生','13900000001','四川 · 成都',current_date+30,4,10,32000,'美食主题，安排熊猫基地'),
('许女士','13900000002','浙江 · 杭州',current_date+26,3,16,28000,'西湖游船，安排茶园体验'),
('周先生','13900000003','西藏 · 林芝',current_date+35,7,6,42000,'全程包车'),
('林女士','13900000004','福建 · 厦门',current_date+23,4,12,36000,'含鼓浪屿船票'),
('陈先生','13900000005','四川 · 九寨沟',current_date+21,5,8,32000,'希望安排景区附近酒店'),
('王女士','13900000006','海南 · 三亚',current_date+17,5,4,24000,'亲子出游，海景房'),
('张先生','13900000007','云南 · 大理',current_date+12,6,20,68000,'公司团建，洱海骑行，含接送机');
UPDATE orders SET status=CASE WHEN customer='林女士' THEN 'done' ELSE 'quoted' END,
quotes=(SELECT jsonb_agg(jsonb_build_object('supplierId',id,'price',budget-id%3*500) ORDER BY id) FROM suppliers WHERE name IN ('远山假期','漫游地接社','行知旅行')),
selected=(SELECT id FROM suppliers WHERE name='远山假期'),remark='含用车、住宿及景区门票，出发前七天确认名单。',quoted_at=now(),
feedback=CASE WHEN customer='林女士' THEN '客户已确认行程' END,
completed_at=CASE WHEN customer='林女士' THEN now() END
WHERE customer IN ('王女士','林女士','许女士');
END IF;
END $$;
