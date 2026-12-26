import type { LucideIcon } from 'lucide-react'
import {
  Boxes,
  Building2,
  ClipboardList,
  CircleGauge,
  CreditCard,
  FileText,
  History,
  Banknote,
  BarChart3,
  Package,
  Receipt,
  RotateCcw,
  ShieldAlert,
  Tag,
  Timer,
  Truck,
  Users,
  Wallet,
  Warehouse,
  Workflow,
} from 'lucide-react'
import { TRADE_ADMIN, TRADE_ADMIN_JOBS_READ } from '../shared/auth/auth-context'

export type NavigationItem = { label: string; path: string; icon: LucideIcon; scopes: string[]; requireAll?: string[] }
export type NavigationGroup = { label: string; items: NavigationItem[] }

export const navigation: NavigationGroup[] = [
  { label: '交易运营', items: [
    { label: '工作台', path: '/', icon: CircleGauge, scopes: [TRADE_ADMIN] },
    { label: '订单', path: '/orders', icon: ClipboardList, scopes: [TRADE_ADMIN] },
    { label: '经营分析', path: '/analytics', icon: BarChart3, scopes: [TRADE_ADMIN] },
  ] },
  { label: '商品与库存', items: [
    { label: '商品', path: '/products', icon: Package, scopes: [TRADE_ADMIN] },
    { label: '仓库与库存', path: '/inventory', icon: Warehouse, scopes: [TRADE_ADMIN] },
    { label: '报价', path: '/quotes', icon: Tag, scopes: [TRADE_ADMIN] },
  ] },
  { label: '资金', items: [
    { label: '支付', path: '/payments', icon: CreditCard, scopes: [TRADE_ADMIN] },
    { label: '实收', path: '/receipts', icon: Banknote, scopes: [TRADE_ADMIN] },
    { label: '对账', path: '/reconciliation', icon: Receipt, scopes: [TRADE_ADMIN] },
    { label: '支付渠道', path: '/payment-channels', icon: Wallet, scopes: [TRADE_ADMIN] },
  ] },
  { label: '履约与售后', items: [
    { label: '履约', path: '/fulfillment', icon: Truck, scopes: [TRADE_ADMIN] },
    { label: '退货', path: '/returns', icon: Boxes, scopes: [TRADE_ADMIN] },
    { label: '退款', path: '/refunds', icon: RotateCcw, scopes: [TRADE_ADMIN] },
  ] },
  { label: '基础资料', items: [
    { label: '商户', path: '/merchant', icon: Building2, scopes: [TRADE_ADMIN] },
    { label: '会员', path: '/members', icon: Users, scopes: [TRADE_ADMIN] },
    { label: '条款', path: '/consents', icon: FileText, scopes: [TRADE_ADMIN] },
  ] },
  { label: '系统管理', items: [
    { label: '准入策略', path: '/admission', icon: ShieldAlert, scopes: [TRADE_ADMIN] },
    { label: 'Outbox', path: '/outbox', icon: Workflow, scopes: [TRADE_ADMIN] },
    { label: '操作日志', path: '/operation-logs', icon: History, scopes: [TRADE_ADMIN] },
    { label: '任务', path: '/jobs', icon: Timer, scopes: [TRADE_ADMIN], requireAll: [TRADE_ADMIN, TRADE_ADMIN_JOBS_READ] },
  ] },
]

// 只对当前账号可见的菜单做本地匹配。输入时不发送单号，也不保存搜索历史。
const synonyms: Record<string, string> = {
  '/inventory': '盘点 补货 缺货 仓库 SKU',
  '/payment-channels': '渠道绑定 冻结 复开 启停复核',
  '/reconciliation': '差异 查单 复核',
  '/operation-logs': '审计 追踪 操作记录',
  '/refunds': '退款审批 售后',
  '/returns': '验收',
  '/analytics': '经营报表 趋势 统计',
  '/receipts': '收款 来款',
}

export function searchNavigation(groups: NavigationGroup[], input: string) {
  const items = groups.flatMap(entry => entry.items.map(item => ({ ...item, group: entry.label })))
  const term = input.trim().toLowerCase()
  const lookup = /^(订单|支付|实收|退款)(?:号|单号)?[：:\s]+([a-z0-9][a-z0-9_-]{0,63})$/i.exec(input.trim())
  if (lookup) {
    const item = items.find(entry => entry.label === lookup[1])
    return item ? [{ ...item, label: item.label + ' ' + lookup[2], group: '打开详情', path: item.path + '/' + encodeURIComponent(lookup[2]) }] : []
  }
  return items.filter(item => {
    const keywords = [item.label, item.group, synonyms[item.path] ?? ''].join(' ').toLowerCase()
    return term.split(/\s+/).every(word => keywords.includes(word))
  }).sort((a, b) => Number(b.label === term) - Number(a.label === term))
}
