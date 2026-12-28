import { randomUUID } from 'node:crypto'
import { failure, GUEST, type Principal } from '@pluxum/domain'
import { definePlugin } from '@pluxum/sdk'
import type {} from '@pluxum/sdk/forum'
import { Result } from 'better-result'
import { z } from 'zod'

import { ExportInfo, ExportPrepareResult } from './contract.ts'
import { EXT_ID, PERM_SELF, PERM_SITE } from './shared.ts'

const SITE_PAGE_SIZE = 50
const THREAD_POST_PAGE_SIZE = 50
const MAX_POSTS_PER_THREAD = 200

export const ExportConfig = z.object({
	maxSiteThreads: z
		.number()
		.int()
		.min(10)
		.max(2000)
		.default(500)
		.meta({
			title: '全站导出主题上限',
			description: '单次全站导出最多包含的公开主题数量（10–2000）',
			'x-i18n': {
				en: {
					title: 'Max threads per site export',
					description: 'Maximum number of public threads included in one site export (10–2000).',
				},
				'pt-PT': {
					title: 'Máximo de tópicos por exportação do site',
					description: 'Número máximo de tópicos públicos incluídos numa exportação (10–2000).',
				},
			},
		}),
	maxUserPosts: z
		.number()
		.int()
		.min(10)
		.max(50)
		.default(50)
		.meta({
			title: '个人导出公开帖子上限',
			description: '单次个人导出最多包含的近期公开帖子数（10–50）',
			'x-i18n': {
				en: {
					title: 'Max posts per self export',
					description: 'Maximum recent public posts included in a member self-export (10–50).',
				},
				'pt-PT': {
					title: 'Máximo de publicações por exportação pessoal',
					description: 'Máximo de publicações públicas recentes numa exportação pessoal (10–50).',
				},
			},
		}),
	linkTtlMinutes: z
		.number()
		.int()
		.min(5)
		.max(1440)
		.default(30)
		.meta({
			title: '下载链接有效时间（分钟）',
			description: '临时导出文件到期后会自动清理',
			'x-i18n': {
				en: {
					title: 'Download link TTL (minutes)',
					description: 'Temporary export files are automatically removed after expiration.',
				},
				'pt-PT': {
					title: 'Validade da ligação de transferência (minutos)',
					description: 'Os ficheiros temporários são removidos automaticamente após expirar.',
				},
			},
		}),
})

export type ExportConfig = z.infer<typeof ExportConfig>

const PrepareInput = z.object({
	scope: z.enum(['self', 'site']),
	format: z.enum(['json', 'markdown']),
})

interface StoredExportMeta {
	readonly ownerId: string
	readonly storageKey: string
	readonly filename: string
	readonly contentType: string
	readonly expiresAtMs: number
}

function dateStamp(now: Date): string {
	return now.toISOString().slice(0, 10)
}

function safeSlug(raw: string): string {
	const cleaned = raw
		.toLowerCase()
		.replaceAll(/[^a-z0-9-]+/g, '-')
		.replaceAll(/^-+|-+$/g, '')
	return cleaned || 'pluxum'
}

export default class ExportPlugin extends definePlugin({
	id: 'export',
	inject: ['forum', 'api'],
	config: ExportConfig,
}) {
	private readonly tracked = new Map<string, StoredExportMeta>()

	override setup(): void {
		this.forum.registerUiSlots({ id: EXT_ID, slots: [] })
		this.forum.registerPermissions({
			id: EXT_ID,
			label: '数据导出',
			labelI18n: { en: 'Data export', 'pt-PT': 'Exportação de dados' },
			nodes: [
				{
					node: PERM_SELF,
					label: '导出个人数据',
					labelI18n: { en: 'Export own data', 'pt-PT': 'Exportar os próprios dados' },
					description: '下载自己公开发表的帖子与资料（JSON / Markdown）',
					descriptionI18n: {
						en: 'Download your own profile and public posts as JSON or Markdown.',
						'pt-PT': 'Transferir o seu perfil e publicações públicas em JSON ou Markdown.',
					},
					default: 'member',
				},
				{
					node: PERM_SITE,
					label: '导出全站公开内容',
					labelI18n: { en: 'Export public site content', 'pt-PT': 'Exportar conteúdo público do site' },
					description: '导出全站版块、公开主题与楼层内容',
					descriptionI18n: {
						en: 'Export all public categories, threads, and posts.',
						'pt-PT': 'Exportar todas as secções públicas, tópicos e publicações.',
					},
					default: 'admin',
				},
			],
		})

		this.forum.registerPaletteCommands({
			id: EXT_ID,
			commands: [
				{
					id: 'open',
					label: '数据导出',
					labelI18n: { en: 'Data export', 'pt-PT': 'Exportação de dados' },
					keywords: ['export', 'backup', 'download', 'gdpr', '导出', '备份'],
					href: '/export',
					signedIn: true,
				},
			],
		})

		this.forum.registerUserRemoval({
			id: `${EXT_ID}.removal`,
			remove: async ({ userId }) => {
				for (const [fileId, meta] of this.tracked.entries()) {
					if (meta.ownerId !== userId) continue
					this.tracked.delete(fileId)
					await this.ctx.cache.delete(`file:${fileId}`)
					await this.ctx.storage.delete(meta.storageKey)
				}
			},
		})

		this.ctx.jobs.memoryEvery('15m', 'cleanup-expired-exports', async () => {
			const now = Date.now()
			for (const [fileId, meta] of this.tracked.entries()) {
				if (meta.expiresAtMs > now) continue
				this.tracked.delete(fileId)
				await this.ctx.cache.delete(`file:${fileId}`)
				await this.ctx.storage.delete(meta.storageKey)
			}
		})

		this.api.registerExtAction({
			extId: EXT_ID,
			action: 'info',
			method: 'GET',
			login: true,
			input: z.object({}),
			output: ExportInfo,
			handle: async ({ principal }) =>
				Result.ok({
					canSelf: this.forum.can(principal, PERM_SELF),
					canSite: this.forum.can(principal, PERM_SITE),
					maxSiteThreads: this.ctx.config.maxSiteThreads,
					maxUserPosts: this.ctx.config.maxUserPosts,
					linkTtlMinutes: this.ctx.config.linkTtlMinutes,
				}),
		})

		this.api.registerExtAction({
			extId: EXT_ID,
			action: 'prepare',
			method: 'POST',
			login: true,
			rate: { limit: 10, windowSeconds: 3600, bucket: 'actions' },
			input: PrepareInput,
			output: ExportPrepareResult,
			handle: ({ principal, input }) => this.prepare(principal, input.scope, input.format),
		})

		this.api.registerExtFile({
			extId: EXT_ID,
			read: ({ principal, fileId }) => this.readExport(principal, fileId),
		})
	}

	private async prepare(
		principal: Principal,
		scope: 'self' | 'site',
		format: 'json' | 'markdown',
	) {
		const { userId } = principal
		if (userId === null) return Result.err(failure('unauthenticated', 'auth.required'))
		const neededPerm = scope === 'site' ? PERM_SITE : PERM_SELF
		if (!this.forum.can(principal, neededPerm)) {
			return Result.err(failure('forbidden', 'permission.denied'))
		}

		const now = new Date()
		const site = this.forum.site()
		const content =
			scope === 'self'
				? await this.buildSelfExport(principal, userId, format, now)
				: await this.buildSiteExport(format, now)

		const ext = format === 'json' ? 'json' : 'md'
		const contentType =
			format === 'json' ? 'application/json; charset=utf-8' : 'text/markdown; charset=utf-8'
		const prefix = scope === 'site' ? `${safeSlug(site.name)}-site` : `${safeSlug(site.name)}-my-data`
		const filename = `${prefix}-${dateStamp(now)}.${ext}`

		const fileId = randomUUID()
		const storageKey = `exports/${fileId}.${ext}`
		const bytes = new TextEncoder().encode(content)
		const ttlMs = this.ctx.config.linkTtlMinutes * 60_000
		const expiresAtMs = now.getTime() + ttlMs
		const meta: StoredExportMeta = {
			ownerId: userId,
			storageKey,
			filename,
			contentType,
			expiresAtMs,
		}

		await this.ctx.storage.put(storageKey, bytes, { contentType })
		await this.ctx.cache.set(`file:${fileId}`, meta, ttlMs)
		this.tracked.set(fileId, meta)

		return Result.ok({
			fileId,
			filename,
			bytes: bytes.byteLength,
			downloadUrl: `/api/forum/ext/${EXT_ID}/files/${fileId}`,
			expiresAt: new Date(expiresAtMs).toISOString(),
			scope,
			format,
		})
	}

	private async readExport(principal: Principal, fileId: string) {
		if (principal.userId === null) return Result.err(failure('unauthenticated', 'auth.required'))
		if (!/^[0-9a-f-]{36}$/i.test(fileId)) return Result.err(failure('not_found', 'route.not_found'))
		const meta =
			(await this.ctx.cache.get<StoredExportMeta>(`file:${fileId}`)) ?? this.tracked.get(fileId)
		if (!meta || meta.expiresAtMs <= Date.now()) {
			return Result.err(failure('not_found', 'route.not_found'))
		}
		if (meta.ownerId !== principal.userId) {
			return Result.err(failure('forbidden', 'permission.denied'))
		}
		const object = await this.ctx.storage.get(meta.storageKey)
		if (!object) return Result.err(failure('not_found', 'route.not_found'))
		const body = new Uint8Array(object.body.byteLength)
		body.set(object.body)
		return Result.ok({
			body,
			contentType: meta.contentType,
			filename: meta.filename,
			size: body.byteLength,
		})
	}

	private async buildSelfExport(
		principal: Principal,
		userId: string,
		format: 'json' | 'markdown',
		now: Date,
	): Promise<string> {
		const [userResult, posts] = await Promise.all([
			this.forum.getUser(userId, principal),
			this.forum.listRecentPublicPostsByUser(userId, this.ctx.config.maxUserPosts),
		])
		const user = userResult.isOk() ? userResult.value : null
		const site = this.forum.site()
		const payload = {
			schema: 'pluxum.export.self.v1',
			exportedAt: now.toISOString(),
			site: { name: site.name, tagline: site.tagline },
			user: user
				? { id: user.id, handle: user.handle, displayName: user.displayName }
				: { id: userId },
			posts: posts.map((post) => ({
				postId: post.postId,
				threadId: post.threadId,
				threadRef: post.threadRef,
				threadTitle: post.threadTitle,
				createdAt: post.createdAt,
				body: post.body,
			})),
		}
		if (format === 'json') return `${JSON.stringify(payload, null, 2)}\n`

		const lines: string[] = [
			`# ${site.name} — Personal Export`,
			'',
			`- Exported at: ${payload.exportedAt}`,
			...(user ? [`- User: ${user.displayName} (@${user.handle})`] : []),
			`- Public posts included: ${posts.length}`,
			'',
		]
		for (const post of posts) {
			lines.push(
				`## ${post.threadTitle || `(Note ${post.threadRef})`}`,
				'',
				`*Posted ${post.createdAt}*`,
				'',
				post.body,
				'',
				'---',
				'',
			)
		}
		return `${lines.join('\n')}\n`
	}

	private async buildSiteExport(format: 'json' | 'markdown', now: Date): Promise<string> {
		const site = this.forum.site()
		const categories = await this.forum.listCategories(GUEST)
		const threadsOut: Array<{
			id: string
			number: number
			slug: string
			kind: string
			categorySlug: string
			title: string
			createdAt: string
			lastPostAt: string
			author: { handle: string; displayName: string } | null
			posts: Array<{
				number: number
				createdAt: string
				author: { handle: string; displayName: string } | null
				body: string
			}>
		}> = []

		const maxThreads = this.ctx.config.maxSiteThreads
		for (let page = 1; threadsOut.length < maxThreads; page += 1) {
			const pageSize = Math.min(SITE_PAGE_SIZE, maxThreads - threadsOut.length)
			const batch = await this.forum.listRecentThreads(
				GUEST,
				{ page, pageSize },
				{ sort: 'new' },
			)
			if (batch.items.length === 0) break
			for (const item of batch.items) {
				const ref = item.slug ? `${item.number}-${item.slug}` : String(item.number)
				const exportedPosts: Array<{
					number: number
					createdAt: string
					author: { handle: string; displayName: string } | null
					body: string
				}> = []
				for (let postPage = 1; exportedPosts.length < MAX_POSTS_PER_THREAD; postPage += 1) {
					const detail = await this.forum.getThread(GUEST, ref, {
						page: postPage,
						pageSize: THREAD_POST_PAGE_SIZE,
					})
					if (detail.isErr()) break
					for (const post of detail.value.posts.items) {
						exportedPosts.push({
							number: post.number,
							createdAt: post.createdAt,
							author: post.author
								? { handle: post.author.handle, displayName: post.author.displayName }
								: null,
							body: post.body,
						})
					}
					if (
						postPage * THREAD_POST_PAGE_SIZE >= detail.value.posts.total ||
						detail.value.posts.items.length < THREAD_POST_PAGE_SIZE
					) {
						break
					}
				}
				threadsOut.push({
					id: item.id,
					number: item.number,
					slug: item.slug,
					kind: item.kind,
					categorySlug: item.category.slug,
					title: item.title,
					createdAt: item.createdAt,
					lastPostAt: item.lastPostAt,
					author: item.author
						? { handle: item.author.handle, displayName: item.author.displayName }
						: null,
					posts: exportedPosts,
				})
				if (threadsOut.length >= maxThreads) break
			}
			if (page * pageSize >= batch.total || batch.items.length < pageSize) break
		}

		const payload = {
			schema: 'pluxum.export.site.v1',
			exportedAt: now.toISOString(),
			site: {
				name: site.name,
				tagline: site.tagline,
				description: site.description,
			},
			categories: categories.map((cat) => ({
				id: cat.id,
				slug: cat.slug,
				name: cat.name,
				description: cat.description,
				kind: cat.kind,
			})),
			threads: threadsOut,
		}
		if (format === 'json') return `${JSON.stringify(payload, null, 2)}\n`

		const lines: string[] = [
			`# ${site.name} — Public Site Export`,
			'',
			`- Exported at: ${payload.exportedAt}`,
			`- Categories: ${categories.length}`,
			`- Threads: ${threadsOut.length}`,
			'',
		]
		for (const thread of threadsOut) {
			lines.push(
				`## [${thread.categorySlug}] ${thread.title || `(Note #${thread.number})`}`,
				'',
				`*Started ${thread.createdAt}${thread.author ? ` by ${thread.author.displayName} (@${thread.author.handle})` : ''}*`,
				'',
			)
			for (const post of thread.posts) {
				lines.push(
					`### #${post.number}${post.author ? ` — ${post.author.displayName}` : ''} (${post.createdAt})`,
					'',
					post.body,
					'',
				)
			}
			lines.push('---', '')
		}
		return `${lines.join('\n')}\n`
	}
}
