-- 为车辆增加必填运营城市字段。
-- 执行前建议备份 mlttcd D1。历史记录先填“未填写”，后续可由本人编辑或管理员校正。
ALTER TABLE VEHICLE ADD COLUMN CITY TEXT NOT NULL DEFAULT '未填写';
CREATE INDEX IF NOT EXISTS vehicle_public_city ON VEHICLE (CITY COLLATE NOCASE, ID) WHERE PASS = 1;
