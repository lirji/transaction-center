import { channelApi } from './channels'
import { reviewApi } from './reviews'
import { numberedApi } from './numbered'
import { outboxApi } from './outbox'
import { reconciliationApi } from './reconciliation'
import { accountsApi } from './accounts'
import { catalogApi } from './catalog'
import { inventoryApi } from './inventory'
import { afterSalesApi } from './afterSales'
import { ordersApi } from './orders'
import { paymentsApi } from './payments'
import { operationsApi } from './operations'
import { administrationApi } from './administration'

export { ApiProblem, setAccessTokenProvider, setUnauthorizedHandler } from './session'
export { describeProblem, fetchCheckout, isUncertainWrite, isVersionConflict } from './transport'
export type { OperationsRange } from './operations'

export const api = {
  ...channelApi,
  ...reviewApi,
  ...numberedApi,
  ...outboxApi,
  ...reconciliationApi,
  ...accountsApi,
  ...catalogApi,
  ...inventoryApi,
  ...afterSalesApi,
  ...ordersApi,
  ...paymentsApi,
  ...operationsApi,
  ...administrationApi,
}

export type {
  AdminAttemptView,
  AdminJobDetail,
  AdminJobView,
  AdminOrderDetail,
  AdminOrderEvidence,
  AdminOrderView,
  AdminPaymentDetail,
  AdminPaymentView,
  AdminQuoteDetail,
  AdminQuoteView,
  AdminReceiptDetail,
  AdminReceiptView,
  AdminRefundDetail,
  AdminReturnDetail,
  AdminReturnView,
  AdmissionPolicy,
  Balance,
  ChannelView,
  CommandResource,
  ConsentDocument,
  CustomerEligibilityResult,
  LedgerEntry,
  Member,
  Merchant,
  OutboxPublication,
  OutboxTask,
  Page,
  Product,
  ReconciliationCase,
  ReconciliationOperation,
  RefundPolicy,
  RefundQueueItem,
  Resource,
  ReturnView,
  Sku,
  Warehouse,
} from './schemas'
