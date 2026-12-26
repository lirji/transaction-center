import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { CircleCheck, Clock3, RefreshCw, ShieldCheck, ScanLine } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { z } from 'zod'
import { fetchCheckout } from '../../shared/api/transport'
import { useAuth } from '../../shared/auth/useAuth'
import './checkout.css'

const labels = {
  SUCCEEDED: '支付成功', CLOSED: '支付已关闭', REVIEWING: '款项核对中',
  PAYMENT_RESTRICTED: '当前支付受限', UNAVAILABLE: '暂无可用付款码',
  RISK_CHECKING: '正在验证支付信息', PROCESSING: '正在确认支付进度', WAITING_PAYMENT: '请扫码支付',
}
const schema = z.object({
  paymentNo: z.string(), expectedAmount: z.int().positive(), currency: z.string().regex(/^[A-Z]{3}$/),
  displayStatus: z.enum(labelsKeys()), nextAction: z.enum(['DISPLAY_QR', 'WAIT', 'STOP']),
  retryAfterSeconds: z.int().min(0).max(300), value: z.string().min(1).max(1024).nullish(),
  expiresAt: z.iso.datetime().nullish(),
})
function labelsKeys() { return Object.keys(labels) as (keyof typeof labels)[] }
type View = z.infer<typeof schema>

export default function CheckoutPage() {
  const { paymentNo = '' } = useParams()
  const { tenantId, subject } = useAuth()
  return <Cashier key={JSON.stringify([tenantId, subject, paymentNo])} paymentNo={paymentNo} />
}

function Cashier({ paymentNo }: { paymentNo: string }) {
  useEffect(() => {
    const title = document.title
    document.title = '安全收银台'
    return () => { document.title = title }
  }, [])
  const [view, setView] = useState<View>()
  const [message, setMessage] = useState('正在读取支付进度')
  const [refresh, setRefresh] = useState(0)
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    let generation = 0
    let pending: AbortController | undefined
    let timer: number | undefined
    let tick: number | undefined
    const deadline = Date.now() + 5 * 60_000
    function clear(text: string) {
      generation++
      pending?.abort()
      window.clearTimeout(timer)
      window.clearInterval(tick)
      setView(undefined)
      setMessage(text)
    }
    async function poll() {
      if (document.hidden) return
      if (Date.now() >= deadline) return clear('查询已暂停，请刷新原单')
      const current = ++generation
      pending = new AbortController()
      const request = pending
      const timeout = window.setTimeout(() => request.abort(), 10_000)
      try {
        const started = Date.now()
        const { status, data, retry, serverDate } = await fetchCheckout(paymentNo, pending.signal)
        if (current !== generation || document.hidden) return
        const next = schema.parse(data)
        if (next.paymentNo !== paymentNo) throw new Error()
        const state = next.displayStatus
        window.clearInterval(tick)
        let delay = next.retryAfterSeconds
        if (status === 200) {
          if (state !== 'WAITING_PAYMENT' || next.nextAction !== 'DISPLAY_QR' || !next.value || !next.expiresAt
            || new TextEncoder().encode(next.value).length > 1024) throw new Error()
          // 浏览器时间偏慢时，以服务器秒级时间和请求耗时保守缩短展示窗口。
          const expiry = Date.parse(next.expiresAt)
          const server = Date.parse(serverDate ?? '')
          const end = Number.isFinite(server) ? Math.min(expiry, started + expiry - server - 1000) : expiry
          const update = () => {
            const left = Math.ceil((end - Date.now()) / 1000)
            if (left <= 0) { clear('付款码已过期，请刷新原单'); return false }
            setSeconds(left)
            return true
          }
          if (!update()) return
          tick = window.setInterval(update, 250)
        } else {
          if (next.value || next.expiresAt) throw new Error()
          const waiting = state === 'RISK_CHECKING' || state === 'PROCESSING'
          if (status === 409) {
            if (next.nextAction !== 'STOP' || waiting || state === 'WAITING_PAYMENT') throw new Error()
            setView(next)
            return
          }
          if (!waiting || next.nextAction !== 'WAIT' || !retry || !/^\d{1,3}$/.test(retry)) throw new Error()
          delay = Math.max(delay, Number(retry))
        }
        if (delay < 1 || delay > 300) throw new Error()
        setView(next)
        timer = window.setTimeout(poll, Math.min(delay * 1000, Math.max(0, deadline - Date.now())))
      } catch {
        if (current === generation) clear('暂时无法获取支付进度')
      } finally {
        window.clearTimeout(timeout)
      }
    }
    function resume() {
      clear('正在读取支付进度')
      if (!document.hidden) void poll()
    }
    document.addEventListener('visibilitychange', resume)
    timer = window.setTimeout(poll, 0)
    return () => {
      generation++
      pending?.abort()
      window.clearTimeout(timer)
      window.clearInterval(tick)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [paymentNo, refresh])

  const paid = view?.displayStatus === 'SUCCEEDED'
  const closed = view?.displayStatus === 'CLOSED'
  const qr = view?.nextAction === 'DISPLAY_QR' && view.value
  const amount = view?.expectedAmount.toString().padStart(3, '0')
  return <main className="cashier">
    <section aria-labelledby="checkout-heading">
      <header><ShieldCheck size={21} /> 安全收银台</header>
      {amount && <div className="checkout-sum"><span>{paid ? '实付金额' : '订单金额'}</span>
        <strong>{view?.currency === 'CNY' ? '¥' : view?.currency} {amount.slice(0, -2)}.{amount.slice(-2)}</strong></div>}
      {qr ? <div className="checkout-qr"><QRCodeSVG value={qr} size={200} marginSize={4} level="M" title="支付二维码" /></div>
        : paid ? <CircleCheck className="checkout-paid" size={56} /> : <Clock3 size={40} />}
      <h1 id="checkout-heading" aria-live="polite">{qr && <ScanLine size={20} />}{view ? labels[view.displayStatus] : message}</h1>
      {qr && <p>付款码剩余有效时间 <b>{seconds}</b> 秒</p>}
      {!paid && !closed && <p>如已付款，请勿重复支付。</p>}
      <footer><span>支付单号</span><code>{paymentNo}</code></footer>
      {!paid && !closed && (view ? view.nextAction === 'STOP' : message !== '正在读取支付进度') &&
        <button onClick={() => { setView(undefined); setMessage('正在读取支付进度'); setRefresh(n => n + 1) }}><RefreshCw size={16} />刷新原单</button>}
    </section>
  </main>
}
