import { defineWebPlugins } from '@pluxum/sdk/web'

import { EXT_ID } from './shared.ts'
import { exportPage } from './web/page.tsx'

export const webPlugins = defineWebPlugins({
	[EXT_ID]: {
		pages: [exportPage],
	},
})
