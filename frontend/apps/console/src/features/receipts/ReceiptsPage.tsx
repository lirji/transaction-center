import { orderRecordListKey } from '../../shared/api/keys'
import { SavedFilters } from '../../components/SavedFilters'
import { NumberedPagePager } from '../../components/NumberedPager'
import { useNumberedList, pageProjection } from '../../shared/ui/useNumberedList'
import { appliedFilters } from '../../shared/ui/appliedFilters'
import { Select } from '../../components/Select'
import { useState } from 'react'
import { Button, Field, PageHeader, Panel } from '../../components/ui'
import { api } from '../../shared/api/client'
import { FormValidationError, parseReceiptDispositionFilter, parseTimeWindow } from '../../shared/api/validate'
import { PageQueryGate } from '../../shared/ui/QueryGate'
import { EmptySelect, FilterBar, TimeRangeFields } from '../../shared/ui/FilterBar'
import { isoFromSearch, useAdminListSearch } from '../../shared/ui/useAdminListSearch'
import { receiptDispositionSchema, adminReceiptViewSchema } from '../../shared/api/schemas'
import { dispositionLabels } from './receiptDisposition'
import { ReceiptRows } from './ReceiptRows'

const DISPOSITIONS = receiptDispositionSchema.options
const NORMAL_RECEIPT = receiptDispositionSchema.enum.NORMAL

export function ReceiptsPage() {
  const { params, after, page, setPage, apply, remove, setAfter, pageSize, setPageSize } = useAdminListSearch()
  const [receiptNo, setReceiptNo] = useState(() => params.get('receiptNo') ?? '')
  const [paymentNo, setPaymentNo] = useState(() => params.get('paymentNo') ?? '')
  const [orderNo, setOrderNo] = useState(() => params.get('orderNo') ?? '')
  const [channelCode, setChannelCode] = useState(() => params.get('channelCode') ?? '')
  const [disposition, setDisposition] = useState(() => params.get('disposition') ?? '')
  const [abnormalOnly, setAbnormalOnly] = useState(() => params.get('abnormalOnly') === 'true')
  const [from, setFrom] = useState(() => isoFromSearch(params, 'createdFrom'))
  const [to, setTo] = useState(() => isoFromSearch(params, 'createdTo'))
  const [businessFrom, setBusinessFrom] = useState(() => isoFromSearch(params, 'confirmedFrom'))
  const [businessTo, setBusinessTo] = useState(() => isoFromSearch(params, 'confirmedTo'))
  const [formError, setFormError] = useState('')

  const conflict = abnormalOnly && disposition === NORMAL_RECEIPT
  const filters = {
    receiptNo: params.get('receiptNo') || undefined,
    paymentNo: params.get('paymentNo') || undefined,
    orderNo: params.get('orderNo') || undefined,
    channelCode: params.get('channelCode') || undefined,
    disposition: params.get('disposition') || undefined,
    abnormalOnly: params.get('abnormalOnly') === 'true' || undefined,
    createdFrom: params.get('createdFrom') || undefined,
    createdTo: params.get('createdTo') || undefined,
    confirmedFrom: params.get('confirmedFrom') || undefined,
    confirmedTo: params.get('confirmedTo') || undefined,
  }
  const urlConflict = filters.abnormalOnly && filters.disposition === NORMAL_RECEIPT
  const incompleteWindow = Boolean(filters.createdFrom) !== Boolean(filters.createdTo) ||
    Boolean(filters.confirmedFrom) !== Boolean(filters.confirmedTo)

  const query = useNumberedList({
    queryKey: orderRecordListKey('admin-receipts', after, pageSize, filters),
    queryFn: ({ signal }) => api.paymentReceipts({ after, limit: pageSize, ...filters }, signal),
    retry: false,
    enabled: !urlConflict && !incompleteWindow,
  }, { path: 'numbered-pages/payment-receipts', schema: adminReceiptViewSchema, after: after, page: page, pageSize: pageSize, filters: filters }, pageProjection)

  function applyPreset(onlyAbnormal: boolean) {
    setFormError('')
    setAbnormalOnly(onlyAbnormal)
    setDisposition('')
    apply({ ...filters, disposition: undefined, abnormalOnly: onlyAbnormal ? 'true' : undefined })
  }

  function submit() {
    setFormError('')
    try {
      const parsed = parseReceiptDispositionFilter(abnormalOnly, disposition)
      const window = parseTimeWindow(from, to)
      const businessWindow = parseTimeWindow(businessFrom, businessTo)
      apply({
        receiptNo: receiptNo.trim() || undefined,
        paymentNo: paymentNo.trim() || undefined,
        orderNo: orderNo.trim() || undefined,
        channelCode: channelCode.trim() || undefined,
        disposition: parsed.disposition,
        abnormalOnly: parsed.abnormalOnly ? 'true' : undefined,
        createdFrom: window?.createdFrom,
        createdTo: window?.createdTo,
        confirmedFrom: businessWindow?.createdFrom,
        confirmedTo: businessWindow?.createdTo,
      })
    } catch (cause) {
      setFormError(cause instanceof FormValidationError || cause instanceof Error ? cause.message : '筛选无效')
    }
  }

  function resetFilters() {
    setReceiptNo('')
    setPaymentNo('')
    setOrderNo('')
    setChannelCode('')
    setDisposition('')
    setAbnormalOnly(false)
    setFrom('')
    setTo('')
    setBusinessFrom('')
    setBusinessTo('')
    setFormError('')
    apply({})
  }

  const activeFilters = appliedFilters(params, remove, [
    ['实收单号', 'receiptNo', () => setReceiptNo('')],
    ['支付单号', 'paymentNo', () => setPaymentNo('')],
    ['订单号', 'orderNo', () => setOrderNo('')],
    ['渠道', 'channelCode', () => setChannelCode('')],
    ['实收分类', 'disposition', () => setDisposition(''), (value) => dispositionLabels[value as keyof typeof dispositionLabels] ?? value],
    ['异常范围', 'abnormalOnly', () => setAbnormalOnly(false), () => '仅异常'],
    ['登记时间', ['createdFrom', 'createdTo'], () => { setFrom(''); setTo('') }],
    ['确认时间', ['confirmedFrom', 'confirmedTo'], () => { setBusinessFrom(''); setBusinessTo('') }],
  ])

  return (
    <div className="workspace queue-workspace">
      <PageHeader
        title="实收"
        actions={<SavedFilters fields="实收分类和异常标记"
          labels={{ disposition: dispositionLabels, abnormalOnly: { true: '仅异常' } }}
          onApply={values => {
            setDisposition(values.disposition ?? '')
            setAbnormalOnly(values.abnormalOnly === 'true')
            setFormError('')
            apply({ ...filters, disposition: values.disposition, abnormalOnly: values.abnormalOnly })
          }} />}
        description="查看渠道实际收款和异常分类。未占用金额用于核对资金，退款资格由退款流程判定。"
      />
      <Panel className="table-panel queue-results">
        <div className="queue-heading"><h2 className="table-title">实收列表</h2><p>核对渠道实际收款、资金占用与异常分类。</p></div>
        <div className="queue-filter">
          <div className="queue-actions" role="group" aria-label="实收队列">
            <Button aria-pressed={!filters.abnormalOnly && !filters.disposition} onClick={() => applyPreset(false)}>全部实收</Button>
            <Button aria-pressed={Boolean(filters.abnormalOnly && !filters.disposition)} onClick={() => applyPreset(true)}>异常实收</Button>
          </div>
          <FilterBar applied={activeFilters}
            onSubmit={submit} onReset={resetFilters} invalid={incompleteWindow || (Boolean(formError) && !conflict)}
            activeAdvanced={[filters.paymentNo, filters.channelCode, filters.createdFrom || filters.createdTo, filters.confirmedFrom || filters.confirmedTo].filter(Boolean).length}
            advanced={<>
              <Field label="支付单号"><input value={paymentNo} onChange={(event) => setPaymentNo(event.target.value)} /></Field>
              <Field label="渠道"><input value={channelCode} onChange={(event) => setChannelCode(event.target.value)} /></Field>
              <TimeRangeFields labelPrefix="登记" from={from} to={to} onFrom={setFrom} onTo={setTo} />
              <TimeRangeFields labelPrefix="确认" from={businessFrom} to={businessTo} onFrom={setBusinessFrom} onTo={setBusinessTo} />
            </>}>
            <Field label="实收单号"><input value={receiptNo} onChange={(event) => setReceiptNo(event.target.value)} /></Field>
            <Field label="订单号"><input value={orderNo} onChange={(event) => setOrderNo(event.target.value)} /></Field>
            <Field label="实收分类"><EmptySelect value={disposition} onChange={setDisposition} options={DISPOSITIONS} optionLabel={(value) => dispositionLabels[value as keyof typeof dispositionLabels]} /></Field>
            <Field label="异常范围" error={conflict ? '仅异常与正常实收互斥' : formError || undefined}>
              <Select value={abnormalOnly ? 'true' : ''} onChange={(value) => setAbnormalOnly(value === 'true')}>
                <option value="">否</option>
                <option value="true">仅异常</option>
              </Select>
            </Field>
          </FilterBar>
        </div>
        {urlConflict || incompleteWindow ? (
          <p className="invalid-filter" role="alert">当前筛选无效，请检查或清空筛选条件。</p>
        ) : (
          <>
            <PageQueryGate query={query} onResetFilters={activeFilters.length ? resetFilters : undefined} emptyTitle="没有收款" emptyDetail="当前筛选没有实收记录。">
              {(page) => <ReceiptRows rows={page.items} />}
            </PageQueryGate>
            <NumberedPagePager numbered={query.numbered} onNumber={setPage} scope={['receipts', filters]} after={after} onPage={setAfter} pageSize={pageSize} onPageSize={setPageSize}
              result={query.isSuccess ? query.data : undefined} />
          </>
        )}
      </Panel>
    </div>
  )
}