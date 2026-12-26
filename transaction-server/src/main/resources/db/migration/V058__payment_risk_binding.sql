CREATE TABLE tc_payment_risk_account (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '风控账户绑定主键',
  tenant_id BIGINT UNSIGNED NOT NULL COMMENT '受审租户',
  member_id BIGINT UNSIGNED NOT NULL COMMENT '该租户真实会员主键',
  account_ref VARCHAR(128) NOT NULL COMMENT '风控方认可的不可逆账户代号，不得填写银行卡号或会员编号',
  created_at DATETIME(3) NOT NULL COMMENT '受审绑定登记时间UTC',
  PRIMARY KEY(id),
  UNIQUE KEY uk_risk_member(tenant_id,member_id),
  UNIQUE KEY uk_risk_account(account_ref),
  FOREIGN KEY(tenant_id,member_id) REFERENCES tc_member(tenant_id,id),
  CHECK(account_ref REGEXP '^[A-Za-z][A-Za-z0-9._:-]{7,127}$')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin COMMENT='支付风控专用账户映射，业务只读，不允许自动推断';

ALTER TABLE tc_payment_risk
  ADD COLUMN account_ref VARCHAR(128) NULL COMMENT '本轮冻结的外部账户代号，缺失不得发起外部评估',
  ADD COLUMN review_ref VARCHAR(128) NULL COMMENT '风控复核或挑战关联决策号，保持待定且禁止自动换轮',
  ADD COLUMN review_rule VARCHAR(128) NULL COMMENT '关联复核的规则版本',
  ADD COLUMN review_model VARCHAR(128) NULL COMMENT '关联复核的模型版本',
  ADD CONSTRAINT chk_risk_review CHECK (
    (review_ref IS NULL AND review_rule IS NULL AND review_model IS NULL) OR
    (state='PENDING' AND review_ref IS NOT NULL AND review_rule IS NOT NULL AND review_model IS NOT NULL));
