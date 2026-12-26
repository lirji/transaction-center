ALTER TABLE tc_payment_attempt
  ADD COLUMN dispatch_started BOOLEAN NOT NULL DEFAULT FALSE COMMENT '当前网络操作代次已领取，避免同一许可并发出站';
