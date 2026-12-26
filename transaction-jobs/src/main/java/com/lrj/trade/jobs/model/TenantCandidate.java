package com.lrj.trade.jobs.model;

/** 租户游标始终推进；到期提示仅用于跳过空领取，不能代替加锁裁决。 */
public record TenantCandidate(long tenant, boolean due) {}
