-- 受审配对流程只在商城锁定支付归属后导入。在线交易账号只读，历史试点不得补猜归属。
CREATE TABLE tc_checkout_pilot_authority (
  commerce_tenant VARCHAR(64) NOT NULL COMMENT '原始商城租户',
  commerce_quote_id CHAR(36) NOT NULL COMMENT '商城不可复用的报价编号',
  tenant_id BIGINT UNSIGNED NOT NULL COMMENT '授权的交易租户',
  quote_ref CHAR(36) NOT NULL COMMENT '已准备且仅归属本路由的交易引用',
  merchant_id VARCHAR(64) NOT NULL COMMENT '商城商户标识',
  store_id VARCHAR(64) NOT NULL COMMENT '商城门店标识',
  scope_version VARCHAR(64) NOT NULL COMMENT '已签收的结算范围版本',
  authority VARCHAR(16) NOT NULL COMMENT '支付权威 COMMERCE 或 TRADE',
  evidence_ref VARCHAR(128) NOT NULL COMMENT '外部路由确认的非敏感审计引用',
  recorded_at DATETIME(3) NOT NULL COMMENT '受审登记时间UTC',
  PRIMARY KEY(commerce_tenant,commerce_quote_id),
  UNIQUE KEY uk_checkout_authority_ref(tenant_id,quote_ref),
  CHECK(authority IN ('COMMERCE','TRADE') AND CHAR_LENGTH(TRIM(evidence_ref))>0)
) ENGINE=InnoDB DEFAULT CHARSET=ascii COLLATE=ascii_bin COMMENT='商城报价唯一支付归属，禁止买家或交易接口自行授权';

ALTER TABLE tc_checkout_pilot_quote_ref
  ADD COLUMN campaign_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT '下单冻结的营销活动',
  ADD COLUMN funder_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT '签价唯一出资方',
  ADD COLUMN eligible_sku VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT '商城签价的原始参与行键',
  ADD COLUMN allocation_version VARCHAR(24) CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT '分摊规则，历史为空须核对',
  ADD UNIQUE KEY uk_pilot_funding_application(tenant_id,funding_application_id),
  ADD CONSTRAINT chk_pilot_allocation CHECK (
    (allocation_version IS NULL AND campaign_id IS NULL AND funder_id IS NULL AND eligible_sku IS NULL)
    OR (allocation_version IS NOT NULL AND allocation_version='QUANTITY_V1' AND native_order_id IS NOT NULL
      AND campaign_id IS NOT NULL AND funder_id IS NOT NULL AND eligible_sku IS NOT NULL));
