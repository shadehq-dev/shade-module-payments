<script setup lang="ts">
import type { Paginated } from '@shadestack/plugin-sdk/shared'
import { formatMoney } from '@shadestack/plugin-sdk/shared'
// Its actions, for `useCan` (the ActionRegistry augmentation).
import '../shared/actions'
import { PAYMENT_STATUSES, type Payment, type PaymentsOverview } from '../shared/payments'

/**
 * The payments the plugins took, at /plugins/payments/list (SHADE decision 0013): whether the stored Mollie key runs in test
 * or live mode, the payments that still need it (so an admin knows before replacing it in the plugin's settings), and
 * the list, filtered by status and plugin. The key itself is a setting of the plugin (Plugins, Payments, Settings),
 * stored encrypted and never shown again.
 */
const { t, locale } = useI18n()
useSeoMeta({ title: () => t('payments.title') })

const { data: overview, error: overviewError, refresh } = await useFetch<PaymentsOverview>('/api/plugins/payments/overview')
const page = ref(1)
const status = ref<'all' | Payment['status']>('all')
const source = ref('')
watch([status, source], () => {
  page.value = 1
})
const { data: list, error: listError, refresh: refreshList } = await useFetch<Paginated<Payment>>('/api/plugins/payments/payments', {
  query: computed(() => ({ page: page.value, perPage: 20, ...(status.value === 'all' ? {} : { status: status.value }), ...(source.value.trim() ? { source: source.value.trim() } : {}) })),
  default: () => ({ items: [], total: 0, page: 1, perPage: 20 })
})
const statusItems = computed(() => [{ label: t('payments.filters.allStatuses'), value: 'all' }, ...PAYMENT_STATUSES.map(value => ({ label: t(`payments.status.${value}`), value }))])

const statusColor = (value: Payment['status']) => value === 'paid' ? 'success' : value === 'open' || value === 'pending' ? 'info' : 'neutral'

const UBadge = resolveComponent('UBadge')
const RelativeTime = resolveComponent('RelativeTime')
/** A table cell's row, as the admin's table gives it. */
type Cell = { row: { original: Payment } }
const columns = computed(() => [
  { accessorKey: 'createdAt', header: t('payments.list.when'), cell: ({ row }: Cell) => h(RelativeTime, { value: row.original.createdAt }) },
  { accessorKey: 'description', header: t('payments.list.description') },
  {
    accessorKey: 'amount',
    header: t('payments.list.amount'),
    cell: ({ row }: Cell) => formatMoney(row.original.amount, locale.value) + (row.original.refunded.amount ? ` (${t('payments.list.refunded', { amount: formatMoney(row.original.refunded, locale.value) })})` : '')
  },
  { accessorKey: 'source', header: t('payments.list.source') },
  {
    accessorKey: 'status',
    header: t('payments.list.status'),
    cell: ({ row }: Cell) => h('span', { class: 'flex gap-1' }, [
      h(UBadge, { variant: 'subtle', color: statusColor(row.original.status) }, () => t(`payments.status.${row.original.status}`)),
      row.original.mode === 'test' ? h(UBadge, { variant: 'outline', color: 'warning' }, () => t('payments.test')) : null
    ])
  }
])
</script>

<template>
  <UDashboardPanel id="payments">
    <template #header>
      <UDashboardNavbar :title="t('payments.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UBadge
            v-if="overview"
            :color="overview.mode === 'live' ? 'success' : 'warning'"
            variant="subtle"
            :label="overview.mode === 'live' ? t('payments.live') : overview.mode === 'test' ? t('payments.testMode') : t('payments.notSetUp')"
            data-testid="payments-mode"
          />
          <UButton
            :label="t('payments.settingsLink')"
            to="/plugin-settings/payments"
            color="neutral"
            variant="outline"
            icon="i-lucide-settings"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <AdminPage :intro="t('payments.intro')">
        <ListError v-if="overviewError" :error="overviewError" @retry="refresh()" />
        <UAlert
          v-else-if="overview?.needKey"
          color="info"
          variant="subtle"
          icon="i-lucide-info"
          :title="t('payments.needKey.title')"
          :description="t('payments.needKey.description', { count: overview.needKey }, overview.needKey)"
          data-testid="payments-need-key"
        />

        <section class="flex flex-col gap-2">
          <h2 class="font-semibold text-highlighted">
            {{ t('payments.list.title') }}
          </h2>
          <div class="flex flex-wrap gap-2">
            <USelect
              v-model="status"
              :items="statusItems"
              :aria-label="t('payments.list.status')"
              class="w-full sm:w-48"
            />
            <UInput
              v-model="source"
              :placeholder="t('payments.filters.plugin')"
              :aria-label="t('payments.list.source')"
              class="w-full sm:w-48"
            />
          </div>
          <ListError v-if="listError" :error="listError" @retry="refreshList()" />
          <template v-else>
            <UTable :data="list.items" :columns="columns">
              <template #empty>
                <ListEmpty icon="i-lucide-credit-card" :title="t('payments.list.empty')" />
              </template>
            </UTable>
            <ListPager v-model:page="page" :total="list.total" :per-page="list.perPage" />
          </template>
        </section>
      </AdminPage>
    </template>
  </UDashboardPanel>
</template>
