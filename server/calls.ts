import { defineModuleCalls } from '@shadestack/module-sdk/server'
import { PAYMENTS_CALLS } from '../shared/calls.ts'
import { cancelPayment, getPayment, getPayments, refundPayment, startPayment } from './service.ts'

/**
 * What the modules that require this one may call (SHADE decision 0012 point 25, D8): each reaches only the caller's
 * own payments (`caller`), in the caller's transaction, for whoever caused the call.
 */
export const provides = defineModuleCalls(PAYMENTS_CALLS, {
  start: (ctx, input, { caller }) => startPayment(ctx, caller, input),
  get: (ctx, { id }, { caller }) => getPayment(ctx, caller, id),
  getMany: (ctx, { ids }, { caller }) => getPayments(ctx, caller, ids),
  cancel: async (ctx, { id }, { caller }) => ({ cancelled: await cancelPayment(ctx, caller, id) }),
  refund: (ctx, input, { caller }) => refundPayment(ctx, caller, input)
})
