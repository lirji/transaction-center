-- 旧程序省略新列仍按 LEGACY 写入。历史行不猜测触发原因。
ALTER TABLE tc_payment_attempt
  ADD COLUMN rule_version VARCHAR(32) NOT NULL DEFAULT 'LEGACY' COMMENT '创建时固定的支付尝试执行规则版本',
  ADD COLUMN previous_status VARCHAR(16) NULL COMMENT '最近一次已提交迁移的原状态',
  ADD COLUMN transition_source VARCHAR(24) NULL COMMENT '最近一次已提交迁移的事件来源',
  ADD COLUMN transition_reason VARCHAR(32) NULL COMMENT '最近一次已提交迁移的决策原因码',
  ADD INDEX ix_attempt_residence (tenant_id,status,updated_at,id);
