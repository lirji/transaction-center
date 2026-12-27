-- 审批命令首次入队保留因果上下文，重投不更新，历史命令允许无追踪信息。
ALTER TABLE tc_refund_workflow
 ADD COLUMN trace_parent VARCHAR(55) NULL COMMENT '首次入队W3C00版追踪父头，旧命令无上下文为NULL',
 ADD CONSTRAINT chk_refund_workflow_trace_parent CHECK (trace_parent IS NULL OR (
   REGEXP_LIKE(trace_parent,'^00-[0-9a-f]{32}-[0-9a-f]{16}-0[01]$','c')
   AND SUBSTRING(trace_parent,4,32)<>'00000000000000000000000000000000'
   AND SUBSTRING(trace_parent,37,16)<>'0000000000000000'));
