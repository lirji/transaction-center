package com.lrj.trade.core.model;

/** 批量当前读的幂等命令，保留请求键用于逐项匹配。 */
public record LockedCommand(String key, String hash, String ref) {}
