/** 两条相向的折带，用于工作区和登录入口。 */
export function TradeMark() {
  return <img src="/trade.svg" alt="" width="36" height="36" />
}

/** 装饰线条与真实经营图表分离，不承载指标。 */
export function FlowLines() {
  return <svg className="flow-lines" viewBox="0 0 720 320" preserveAspectRatio="none" aria-hidden="true">
    {Array.from({ length: 34 }, (_, i) => <path key={i} fill="none" stroke="currentColor" strokeWidth="1.2"
      d={`M-20 ${236 + i * 4} C180 ${330 - i * 10} 265 ${-130 + i * 17} 455 ${120 + i * 5} S650 ${190 - i * 8} 760 ${-70 + i * 6}`} />)}
  </svg>
}
