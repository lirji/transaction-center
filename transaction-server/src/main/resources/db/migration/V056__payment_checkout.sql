CREATE TABLE tc_channel_profile_version (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '内部主键',
  tenant_id BIGINT UNSIGNED NOT NULL COMMENT '所属租户',
  channel_id BIGINT UNSIGNED NOT NULL COMMENT '原商户渠道',
  binding_version BIGINT UNSIGNED NOT NULL COMMENT '递增版本，最大版本供新尝试使用',
  binding_ref VARCHAR(64) NOT NULL COMMENT '全局不透明通知路由',
  environment VARCHAR(16) NOT NULL COMMENT '隔离环境',
  app_ref VARCHAR(255) NOT NULL COMMENT '签约应用引用',
  credential_version_ref VARCHAR(255) NOT NULL COMMENT '托管凭据版本引用，禁止明文',
  product_code VARCHAR(64) NOT NULL COMMENT '签约扫码产品',
  created_at DATETIME(3) NOT NULL COMMENT '登记时间UTC',
  PRIMARY KEY(id),
  UNIQUE KEY uk_profile_version(tenant_id,channel_id,binding_version),
  UNIQUE KEY uk_profile_route(binding_ref),
  FOREIGN KEY(tenant_id,channel_id) REFERENCES tc_merchant_channel(tenant_id,id),
  CHECK(binding_version>0 AND binding_ref REGEXP '^[A-Za-z0-9_-]{16,64}$'),
  CHECK(app_ref<>'' AND credential_version_ref<>'' AND product_code<>'' AND environment<>'')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin COMMENT='受审追加的扫码产品绑定，历史版本只读';

CREATE TABLE tc_channel_request_map (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '内部主键',
  tenant_id BIGINT UNSIGNED NOT NULL COMMENT '所属租户',
  channel_id BIGINT UNSIGNED NOT NULL COMMENT '原商户渠道',
  binding_version BIGINT UNSIGNED NOT NULL COMMENT '首次受理时冻结版本',
  internal_no VARCHAR(96) NOT NULL COMMENT '内部原请求号',
  external_no VARCHAR(128) NOT NULL COMMENT '渠道原请求号，重放不变',
  operation VARCHAR(16) NOT NULL COMMENT '业务类型',
  expires_at DATETIME(3) NOT NULL COMMENT '原订单支付截止UTC',
  created_at DATETIME(3) NOT NULL COMMENT '受理时间UTC',
  PRIMARY KEY(id),
  UNIQUE KEY uk_map_internal(tenant_id,operation,internal_no),
  UNIQUE KEY uk_map_external(tenant_id,channel_id,operation,external_no),
  FOREIGN KEY(tenant_id,channel_id,binding_version) REFERENCES tc_channel_profile_version(tenant_id,channel_id,binding_version),
  CHECK(operation IN ('PAYMENT','REFUND'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin COMMENT='不可变原号映射，渠道主键唯一确定收款主体';

CREATE TABLE tc_payment_checkout_action (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '内部主键',
  tenant_id BIGINT UNSIGNED NOT NULL COMMENT '所属租户',
  attempt_id BIGINT UNSIGNED NOT NULL COMMENT '原支付尝试',
  version BIGINT UNSIGNED NOT NULL COMMENT '生成时尝试版本',
  ciphertext BLOB NOT NULL COMMENT '扫码载荷认证密文',
  key_version VARCHAR(64) NOT NULL COMMENT '展示密钥版本',
  expires_at DATETIME(3) NOT NULL COMMENT '最晚展示时间UTC',
  created_at DATETIME(3) NOT NULL COMMENT '首次生成时间UTC',
  PRIMARY KEY(id),
  UNIQUE KEY uk_action_attempt(tenant_id,attempt_id),
  KEY idx_action_expiry(expires_at,id),
  FOREIGN KEY(tenant_id,attempt_id) REFERENCES tc_payment_attempt(tenant_id,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin COMMENT='支付扫码展示动作，过期不代表可靠关闭';
