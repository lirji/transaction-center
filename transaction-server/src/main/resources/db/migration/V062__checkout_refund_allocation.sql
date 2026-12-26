-- 单一出资方的逐件分摊须在登记权威时明确签收，历史路由不得隐式授权。
ALTER TABLE tc_checkout_pilot_authority
  ADD COLUMN allocation_version VARCHAR(24) NULL COMMENT '已与出资方签收的冲正规则，未登记不允许新单',
  ADD CONSTRAINT chk_authority_allocation CHECK (allocation_version IS NULL OR allocation_version='QUANTITY_V1');

ALTER TABLE tc_checkout_pilot_quote_ref
  ADD COLUMN allocation_caller CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT '下单时受审机器主体摘要，禁止配置变更后读取其他主体证据';

CREATE TABLE tc_checkout_pilot_line (
  tenant_id BIGINT UNSIGNED NOT NULL COMMENT '交易租户',
  order_id BIGINT UNSIGNED NOT NULL COMMENT '原生订单',
  order_item_id BIGINT UNSIGNED NOT NULL COMMENT '原生订单明细',
  commerce_sku VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '原始签价的商城商品行键',
  PRIMARY KEY(tenant_id,order_id,order_item_id),
  UNIQUE KEY uk_pilot_line(tenant_id,order_id,commerce_sku),
  FOREIGN KEY(tenant_id,order_id,order_item_id) REFERENCES tc_order_item(tenant_id,order_id,id)
) ENGINE=InnoDB COMMENT='试点订单逐行映射，退款不依赖实时商品配置';

ALTER TABLE tc_refund_component_budget
  ADD COLUMN allocation_quantity BIGINT UNSIGNED NULL DEFAULT 0 COMMENT '自动分摊累计成功数量，无法还原则置空待核';

ALTER TABLE tc_refund_item
  ADD COLUMN evidence_version BIGINT UNSIGNED NULL COMMENT '原退款成功时的订单证据版本，历史或非试点为空',
  ADD COLUMN reversal_minor BIGINT UNSIGNED NULL COMMENT '本次应冲正的优惠分，已确认成功但分摊待核时为空',
  ADD CONSTRAINT chk_refund_reversal CHECK (
    (evidence_version IS NULL AND reversal_minor IS NULL)
    OR (evidence_version IS NOT NULL AND evidence_version>0 AND component_type='GOODS'
      AND (reversal_minor IS NULL OR reversal_minor<=9007199254740991)));
