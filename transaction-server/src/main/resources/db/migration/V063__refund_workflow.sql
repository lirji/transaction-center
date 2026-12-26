CREATE TABLE tc_refund_workflow (
  tenant_id BIGINT UNSIGNED NOT NULL COMMENT '审批所属租户',
  refund_no VARCHAR(64) NOT NULL COMMENT '永久退款号，一单一个发起命令',
  event_id CHAR(36) NOT NULL COMMENT '流程收件箱永久去重号',
  payload TEXT NOT NULL COMMENT '冻结的流程命令原文，不含密钥与申请原因',
  payload_hash CHAR(64) NOT NULL COMMENT '原文与租户、退款号、事件号联合摘要',
  status VARCHAR(16) NOT NULL COMMENT 'PENDING 待投或租用，SENT 已确认，SKIPPED 已失效，REVIEW 待核对',
  attempts INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '累计领取次数，兼作租约版本',
  available_at DATETIME(3) NOT NULL COMMENT '下次可领取或租约截止 UTC',
  updated_at DATETIME(3) NOT NULL COMMENT '最近一次处理 UTC',
  broker_partition INT NULL COMMENT '确认分区',
  broker_offset BIGINT NULL COMMENT '确认偏移',
  PRIMARY KEY (tenant_id,refund_no),
  UNIQUE KEY uk_workflow_event(event_id),
  KEY ix_workflow_due(tenant_id,status,available_at,refund_no),
  CONSTRAINT fk_workflow_refund FOREIGN KEY (tenant_id,refund_no) REFERENCES tc_refund(tenant_id,refund_no),
  CONSTRAINT chk_workflow_status CHECK (status IN ('PENDING','SENT','SKIPPED','REVIEW')),
  CONSTRAINT chk_workflow_ack CHECK ((status='SENT' AND broker_partition IS NOT NULL AND broker_offset IS NOT NULL
      AND broker_partition>=0 AND broker_offset>=0) OR (status<>'SENT' AND broker_partition IS NULL AND broker_offset IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin COMMENT='退款审批流程发起凭据，独立于退款资金许可与到期任务';
