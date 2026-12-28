import { useLingui } from '@lingui/react'
import {
	defineWebPluginPage,
	useExtAction,
	useViewer,
	type WebPluginPageProps,
} from '@pluxum/sdk/web'
import { Button, ButtonAnchor, FormError, Notice, PageHeader, Panel, Timestamp } from '@pluxum/ui'
import { Download } from 'lucide-react'

import type { ExportInfo, ExportPrepareResult } from '../contract.ts'
import { EXT_ID } from '../shared.ts'

export const exportPage = defineWebPluginPage<ExportInfo>({
	path: '/export',
	loader: async ({ api, i18n }) => {
		const info = api.orThrow(await api.call<ExportInfo>(`/ext/${EXT_ID}/info`))
		return {
			title: i18n._('export.title'),
			description: i18n._('export.about'),
			data: info,
		}
	},
	component: ExportPage,
})

function unwrapExport(data: unknown): ExportPrepareResult | null {
	if (typeof data !== 'object' || data === null || !('value' in data)) return null
	return (data as { value: ExportPrepareResult }).value ?? null
}

function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
	return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function ExportPage({ data }: WebPluginPageProps<ExportInfo>) {
	const { _ } = useLingui()
	const viewer = useViewer()
	const selfAction = useExtAction(EXT_ID)
	const siteAction = useExtAction(EXT_ID)

	if (!viewer?.user) {
		return (
			<>
				<PageHeader title={_('export.title')} description={_('export.about')} />
				<Notice>{_('export.login')}</Notice>
			</>
		)
	}

	const selfFile = unwrapExport(selfAction.data)
	const siteFile = unwrapExport(siteAction.data)

	return (
		<div className="export-page">
			<PageHeader title={_('export.title')} description={_('export.about')} />

			{data.canSelf && (
				<Panel className="export-card">
					<h2 className="export-heading">{_('export.self_heading')}</h2>
					<p className="export-meta">{_('export.self_desc')}</p>
					<div className="export-actions">
						<Button
							type="button"
							tone="primary"
							isPending={selfAction.busy}
							isDisabled={selfAction.busy}
							onPress={() => selfAction.submit('prepare', { scope: 'self', format: 'json' })}
						>
							{_('export.format_json')}
						</Button>
						<Button
							type="button"
							tone="secondary"
							isPending={selfAction.busy}
							isDisabled={selfAction.busy}
							onPress={() => selfAction.submit('prepare', { scope: 'self', format: 'markdown' })}
						>
							{_('export.format_markdown')}
						</Button>
					</div>
					<FormError message={selfAction.error} />
					{selfFile && <DownloadReady file={selfFile} />}
				</Panel>
			)}

			{data.canSite && (
				<Panel className="export-card">
					<h2 className="export-heading">{_('export.site_heading')}</h2>
					<p className="export-meta">{_('export.site_desc')}</p>
					<div className="export-actions">
						<Button
							type="button"
							tone="primary"
							isPending={siteAction.busy}
							isDisabled={siteAction.busy}
							onPress={() => siteAction.submit('prepare', { scope: 'site', format: 'json' })}
						>
							{_('export.format_json')}
						</Button>
						<Button
							type="button"
							tone="secondary"
							isPending={siteAction.busy}
							isDisabled={siteAction.busy}
							onPress={() => siteAction.submit('prepare', { scope: 'site', format: 'markdown' })}
						>
							{_('export.format_markdown')}
						</Button>
					</div>
					<FormError message={siteAction.error} />
					{siteFile && <DownloadReady file={siteFile} />}
				</Panel>
			)}

			{!data.canSelf && !data.canSite && <Notice>{_('export.no_permission')}</Notice>}
		</div>
	)
}

function DownloadReady({ file }: { file: ExportPrepareResult }) {
	const { _ } = useLingui()
	return (
		<div className="export-ready">
			<p className="export-meta">
				<code>{file.filename}</code> · {formatBytes(file.bytes)} · {_('export.expires')}{' '}
				<Timestamp iso={file.expiresAt} />
			</p>
			<ButtonAnchor href={file.downloadUrl} tone="primary">
				<Download aria-hidden size={14} />
				{_('export.download')}
			</ButtonAnchor>
		</div>
	)
}
