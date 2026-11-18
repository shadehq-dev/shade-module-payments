import { pluginE2eConfig } from '@shadestack/e2e/plugin-config'

// The admin, against SHADE's test instance with this plugin installed as a package (SHADE's e2e/plugin-config.ts).
export default pluginE2eConfig(new URL('..', import.meta.url))
