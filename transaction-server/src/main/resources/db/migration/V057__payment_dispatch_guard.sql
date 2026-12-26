-- 操作代次与资金状态版本分离，持原尝试行锁即可为两种任务串行分配许可。
ALTER TABLE tc_payment_attempt
  ADD COLUMN dispatch_epoch BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '跨任务网络操作代次，接管递增',
  ADD COLUMN dispatch_until DATETIME(3) NULL COMMENT '本次本地出站许可截止UTC，过期只可先查原号',
  ADD COLUMN dispatch_operation VARCHAR(16) NULL COMMENT '当前操作，网络结束后释放',
  ADD COLUMN close_uncertain BOOLEAN NOT NULL DEFAULT FALSE COMMENT '关单已发且无法证明安全重试，只可查原号',
  ADD CONSTRAINT chk_payment_dispatch CHECK (
    (dispatch_until IS NULL AND dispatch_operation IS NULL) OR
    (dispatch_until IS NOT NULL AND dispatch_operation IS NOT NULL AND dispatch_operation IN ('CREATE','QUERY','CLOSE') AND dispatch_epoch>0));
