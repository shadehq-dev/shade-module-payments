import { pluginTestConfig } from '@shadestack/plugin-sdk/test-database'
import { defineConfig } from 'vitest/config'

// The service tests run on SHADE's test Postgres server (its postgres-test container, started for them, or
// SHADE_TEST_DATABASE_URL), where they only make throwaway databases.
export default defineConfig(pluginTestConfig())
