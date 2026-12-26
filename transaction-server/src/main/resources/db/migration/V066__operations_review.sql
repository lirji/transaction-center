CREATE TABLE tc_operations_review (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY COMMENT '复核流水顺序',
  tenant_id BIGINT UNSIGNED NOT NULL COMMENT '资源所属租户',
  review_no CHAR(36) NOT NULL COMMENT '不可复用申请号',
  kind VARCHAR(16) NOT NULL COMMENT 'CHANNEL渠道或CASE差异',
  target_no VARCHAR(64) NOT NULL COMMENT '渠道主键或差异原编号',
  target_version BIGINT UNSIGNED NOT NULL COMMENT '申请时锁定的资源版本',
  action_code VARCHAR(16) NOT NULL COMMENT '冻结、复开或查证意见',
  ticket VARCHAR(48) NOT NULL COMMENT '外部工单编号，不存正文',
  requester CHAR(64) NOT NULL COMMENT '申请身份摘要',
  requested_at DATETIME(3) NOT NULL COMMENT '申请时间UTC',
  status VARCHAR(16) NOT NULL DEFAULT 'PENDING' COMMENT '待复核、通过或驳回',
  reviewer CHAR(64) COMMENT '独立复核身份摘要',
  reviewed_at DATETIME(3) COMMENT '复核时间UTC',
  UNIQUE KEY uk_review (tenant_id,review_no),
  KEY ix_target (tenant_id,kind,target_no,target_version,id),
  CHECK ((kind='CHANNEL' AND action_code IN ('FREEZE','REOPEN')) OR (kind='CASE' AND action_code IN ('ESCALATE','VERIFIED'))),
  CHECK ((status='PENDING' AND reviewer IS NULL AND reviewed_at IS NULL) OR
    (status IN ('APPROVED','REJECTED') AND reviewer IS NOT NULL AND reviewer<>requester AND reviewed_at IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='双人复核记录，差异意见不产生账务效果';
