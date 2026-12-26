CREATE TABLE tc_shipment_line (
  tenant_id BIGINT UNSIGNED NOT NULL COMMENT '订单所属租户',
  order_id BIGINT UNSIGNED NOT NULL COMMENT '获得履约资格的订单',
  item_id BIGINT UNSIGNED NOT NULL COMMENT '冻结订单行',
  ordered BIGINT UNSIGNED NOT NULL COMMENT '原订单数量上限',
  shipped BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '累计已出库数量，不再扣交易库存',
  delivered BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '累计已实际交付数量',
  PRIMARY KEY (tenant_id,order_id,item_id),
  CONSTRAINT fk_shipment_order_item FOREIGN KEY (tenant_id,order_id,item_id) REFERENCES tc_order_item(tenant_id,order_id,id),
  CONSTRAINT chk_shipment_quantities CHECK (ordered>0 AND shipped<=ordered AND delivered<=shipped)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin COMMENT='实物履约资格及分行出库交付上限';

CREATE TABLE tc_shipment_fact (
  tenant_id BIGINT UNSIGNED NOT NULL COMMENT '可信来源租户',
  batch_no VARCHAR(96) NOT NULL COMMENT '仓储批次行号，租户内永久唯一',
  stage VARCHAR(16) NOT NULL COMMENT 'SHIPPED 出库或 DELIVERED 实际交付',
  receipt_no CHAR(36) NOT NULL COMMENT '首次受理回执号',
  order_id BIGINT UNSIGNED NOT NULL COMMENT '原订单主键',
  item_id BIGINT UNSIGNED NOT NULL COMMENT '原订单行主键',
  quantity BIGINT UNSIGNED NOT NULL COMMENT '本批行完整数量',
  actor_key CHAR(64) NOT NULL COMMENT '来源身份摘要',
  evidence_ref VARCHAR(255) NOT NULL COMMENT '仓储或交付证据引用，不存个人明文',
  observed_at DATETIME(3) NOT NULL COMMENT '首次受理 UTC 时间',
  PRIMARY KEY (tenant_id,batch_no,stage),
  UNIQUE KEY uk_shipment_receipt(tenant_id,receipt_no),
  KEY ix_shipment_item(tenant_id,order_id,item_id),
  CONSTRAINT fk_shipment_line FOREIGN KEY (tenant_id,order_id,item_id) REFERENCES tc_shipment_line(tenant_id,order_id,item_id),
  CONSTRAINT chk_shipment_fact CHECK (quantity>0 AND stage IN ('SHIPPED','DELIVERED'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin COMMENT='分批出库与实际交付永久事实';
