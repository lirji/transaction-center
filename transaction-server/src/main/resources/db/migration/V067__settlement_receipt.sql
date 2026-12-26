CREATE TABLE tc_settlement_receipt (
  tenant_id BIGINT UNSIGNED NOT NULL COMMENT '签名令牌所属租户',
  stream_code VARCHAR(16) NOT NULL COMMENT '独立消费方 BENEFIT、MARKETING、ERP',
  order_id BIGINT UNSIGNED NOT NULL COMMENT '原订单主键',
  evidence_version BIGINT UNSIGNED NOT NULL COMMENT '已确认资金事实的订单版本',
  event_id CHAR(36) NOT NULL COMMENT '首次提交凭据的交易事件号',
  business_ref VARCHAR(64) NOT NULL COMMENT '原收款号或成功退款号，双通知共用',
  basis_hash CHAR(64) NOT NULL COMMENT '冻结的业务证据摘要，不含传输身份',
  amount BIGINT UNSIGNED NOT NULL COMMENT '当次本金最小单位',
  cumulative_refunded BIGINT UNSIGNED NOT NULL COMMENT '截至本次的累计成功退款本金',
  currency CHAR(3) NOT NULL COMMENT '原交易币种',
  subsidy_minor BIGINT UNSIGNED NULL COMMENT '营销核销或冲正额，其他消费方为空',
  effect_code VARCHAR(24) NOT NULL COMMENT '外部凭据对应的业务动作',
  voucher_no VARCHAR(96) NOT NULL COMMENT '消费方永久唯一的脱敏凭据行号',
  actor_key CHAR(64) NOT NULL COMMENT '首次确认的机器主体摘要',
  accepted_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '本地确认时间UTC',
  PRIMARY KEY(tenant_id,stream_code,order_id,evidence_version),
  UNIQUE KEY uk_receipt_event(tenant_id,stream_code,event_id),
  UNIQUE KEY uk_receipt_fact(tenant_id,stream_code,business_ref),
  UNIQUE KEY uk_receipt_voucher(tenant_id,stream_code,voucher_no),
  FOREIGN KEY(tenant_id,order_id) REFERENCES tc_order(tenant_id,id),
  CHECK (amount>0 AND evidence_version>0),
  CHECK ((stream_code='MARKETING' AND subsidy_minor IS NOT NULL AND effect_code IN ('REDEEM','REVERSE'))
    OR (stream_code='BENEFIT' AND subsidy_minor IS NULL AND effect_code IN ('GRANT','RECLAIM','NO_CHANGE'))
    OR (stream_code='ERP' AND subsidy_minor IS NULL AND effect_code IN ('POST','REVERSE')))
) ENGINE=InnoDB DEFAULT CHARSET=ascii COLLATE=ascii_bin COMMENT='外部业务完成凭据，仅追加，不代替下游账本';
