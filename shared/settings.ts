import type { FieldDescriptor, InferSettings } from '@shadestack/module-sdk/shared'

/**
 * The module's settings (the Modules page's form): Mollie's API key, required, so the module "needs setup" and cannot
 * be switched on without it, and the modules that require it wait for it. A secret: sealed in the database and never
 * shown again. A test key (`test_…`) takes no real money.
 */
export const SETTINGS_FIELDS = [
  { kind: 'text', name: 'mollieApiKey', label: 'payments.settings.mollieApiKey', help: 'payments.settings.mollieApiKeyHelp', required: true, maxLength: 200 }
] as const satisfies readonly FieldDescriptor[]

/** The settings that are secrets. */
export const SECRET_SETTINGS = ['mollieApiKey'] as const

export type PaymentsSettingValues = InferSettings<typeof SETTINGS_FIELDS>
