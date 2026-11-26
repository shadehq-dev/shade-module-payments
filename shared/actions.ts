/** Permissions of the payments plugin, each with its classes (decision 0010; none has any). */
export const PAYMENTS_ACTIONS = {
  /** The Payments screen: every payment the plugins took, with what each was for. Admins only by default. */
  'payments.payments.read': [],
  /** Read the payments' numbers through the AI's tools: counts and amounts by status, never a checkout address. */
  'payments.read': []
} as const

declare module '@shadestack/plugin-sdk/shared' {
  interface ActionRegistry {
    'payments.payments.read': true
    'payments.read': true
  }
}
