CREATE TABLE tc_payment_worker_health (
  tenant_id BIGINT UNSIGNED NOT NULL COMMENT '配置批准的试点租户',
  observed_at DATETIME(3) NOT NULL COMMENT '具备风控与发布能力的工作进程最近健康时间（主库UTC）',
  PRIMARY KEY (tenant_id)
) ENGINE=InnoDB COMMENT='新支付准入使用的工作进程健康信号，不参与历史资金恢复';
