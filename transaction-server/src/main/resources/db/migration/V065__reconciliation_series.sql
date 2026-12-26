CREATE TABLE tc_reconciliation_series (
 tenant_id BIGINT UNSIGNED NOT NULL COMMENT '可信报告租户',
 series_key CHAR(64) NOT NULL COMMENT '来源、渠道、账日、稳定行键和差异类型的联合摘要',
 created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '首次串行受理时间 UTC',
 PRIMARY KEY (tenant_id,series_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin COMMENT='差异修订串行化键，历史证据仍以差异案件为准';
