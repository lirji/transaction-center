"""仓库报告和离线核对共用的外部验收项目。"""

# 固定必检项不能由提交材料自行裁剪。按拟开放范围核对外围系统及禁用边界。
CHECKS = {
    'CHANNEL': ('渠道', '签约主体、产品、凭据轮换、历史验签与跨商户拒绝'),
    'PAYMENT': ('支付', '真实受理、实收、丢响应查单、重复回调与关单'),
    'RISK': ('风控', '风控许可、人工接续与超时拒绝'),
    'APPROVAL': ('审批', '退款审批分权、回调验签、重复审批与审计'),
    'REFUND': ('退款', '部分原路退、并发额度、未知结果查退与补偿'),
    'RECONCILIATION': ('财务', '完整日切、在途与未达账逐笔核销'),
    'SYSTEMS': ('业务', '同一脱敏订单贯通商城、营销、仓储、权益及财务，核对未开放范围'),
    'CAPACITY': ('运维', '渠道预算、预计峰值及两倍突发、限流与积压消退'),
    'ON_CALL': ('值班', '主备接警与恢复通知、链路定位、停新权限及双人复开'),
    'DISASTER': ('运维', '跨故障域非计划切换、已确认资金恢复与长时积压续发'),
    'ROLLBACK': ('发布', '滚动升级和回退兼容，停新后保留验签、查单、退款与对账'),
}
SCOPE = dict(tenantRef='', merchantRef='', channel='', product='', environmentRef='',
             artifactDigest='', rollbackDigest='', currency='', singleLimitMinor=0, dailyLimitMinor=0,
             peakRps=0, rtoSeconds=0, rpoSeconds=None, windowStart='', windowEnd='', approvalRef='')
MEASURES = dict(unexplainedDifferences=None, missingCommittedLedgerRows=None,
                peakRps=None, burstRps=None, rtoSeconds=None, rpoSeconds=None)


def template(commit, run):
    return dict(commit=commit, run=run, scope=SCOPE.copy(), measures=MEASURES.copy(),
                checks={key: dict(status='NOT_RUN', evidenceRef='', ownerRef='', reviewedAt='')
                        for key in CHECKS})
