import { moduleE2eConfig } from '@shadestack/e2e/module-config'

// The admin, against SHADE's test instance with this module installed as a package (SHADE's e2e/module-config.ts).
export default moduleE2eConfig(new URL('..', import.meta.url))
