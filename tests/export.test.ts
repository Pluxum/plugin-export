import type { Principal, RecentThreadsDto, ThreadDetailDto, ViewerCategoryDto } from '@pluxum/domain'
import { createTestRuntime, type TestRuntimeHarness } from '@pluxum/runtime/testing'
import { definePlugin } from '@pluxum/sdk'
import type { ApiService, ExtFileContribution, ForumService } from '@pluxum/sdk/forum'
import { Result } from 'better-result'
import { afterEach, beforeEach, expect, test } from 'vitest'

import type { ExportPrepareResult } from '../src/contract.ts'
import ExportPlugin from '../src/index.ts'
import { PERM_SELF, PERM_SITE } from '../src/shared.ts'

const alice: Principal = { userId: '00000000-0000-4000-8000-000000000001', roles: ['member'] }
const bob: Principal = { userId: '00000000-0000-4000-8000-000000000002', roles: ['member'] }
const admin: Principal = { userId: '00000000-0000-4000-8000-000000000009', roles: ['admin'] }

type Action = Parameters<ApiService['registerExtAction']>[0]
let actions: Map<string, Action>
let fileHandler: ExtFileContribution | undefined
let removeUser: (userId: string) => Promise<void>
let harness: TestRuntimeHarness

const CATEGORIES: ViewerCategoryDto[] = [
	{
		id: 'cat-1',
		slug: 'general',
		name: 'General',
		description: 'Main board',
		kind: 'board',
		position: 10,
		threadCount: 1,
		postCount: 2,
		can: { createThread: true, reply: true },
	},
]

const THREADS: RecentThreadsDto['items'] = [
	{
		id: 't-1',
		number: 1,
		slug: 'welcome',
		ref: '1-welcome',
		kind: 'topic',
		categoryId: 'cat-1',
		category: { id: 'cat-1', slug: 'general', name: 'General' },
		title: 'Welcome to Pluxum',
		author: { id: alice.userId!, handle: 'alice', displayName: 'Alice' },
		pinned: false,
		locked: false,
		replyCount: 1,
		createdAt: '2026-12-01T00:00:00.000Z',
		lastPostAt: '2026-12-01T01:00:00.000Z',
		ext: {},
	},
]

const DETAIL: ThreadDetailDto = {
	thread: {
		id: 't-1',
		number: 1,
		slug: 'welcome',
		ref: '1-welcome',
		kind: 'topic',
		categoryId: 'cat-1',
		title: 'Welcome to Pluxum',
		author: { id: alice.userId!, handle: 'alice', displayName: 'Alice' },
		pinned: false,
		locked: false,
		replyCount: 1,
		createdAt: '2026-12-01T00:00:00.000Z',
		lastPostAt: '2026-12-01T01:00:00.000Z',
		ext: {},
	},
	category: {
		id: 'cat-1',
		slug: 'general',
		name: 'General',
		description: 'Main board',
		position: 10,
		kind: 'board',
		threadCount: 1,
		postCount: 2,
	},
	posts: {
		items: [
			{
				id: 'p-1',
				threadId: 't-1',
				number: 1,
				author: { id: alice.userId!, handle: 'alice', displayName: 'Alice' },
				body: 'Hello forum!',
				bodyFormat: 'markdown',
				bodyHtml: '<p>Hello forum!</p>',
				deleted: false,
				createdAt: '2026-12-01T00:00:00.000Z',
				editedAt: null,
				parentId: null,
				replyTo: null,
				replies: { items: [], total: 0 },
				can: { edit: false, delete: false },
				ext: {},
			},
		],
		page: 1,
		pageSize: 50,
		total: 1,
	},
	can: { reply: true, edit: false, delete: false, moderate: false, move: false },
}

class FakeForum extends definePlugin({ id: 'fake-forum', provides: 'forum' }) {
	override setup(): ForumService {
		const used: Partial<ForumService> = {
			registerUiSlots: () => () => {},
			registerPermissions: () => () => {},
			registerPaletteCommands: () => () => {},
			registerUserRemoval: ({ remove }) => {
				removeUser = async (userId) => {
					await remove({ userId, ghostId: '00000000-0000-4000-8000-000000000099' })
				}
				return () => {}
			},
			site: () => ({
				name: 'Pluxum Demo',
				tagline: 'Modular forum',
				description: 'Test community',
				defaultTheme: 'nord',
				defaultLocale: 'en',
				locales: ['zh-CN', 'en'],
				brand: { logo: null, icon: null, social: null },
			}),
			can: (principal, action) => {
				if (action === PERM_SITE) return principal.roles.includes('admin')
				if (action === PERM_SELF) return principal.userId !== null
				return false
			},
			getUser: async (id) =>
				Result.ok({ id, handle: 'alice', displayName: 'Alice' }),
			listRecentPublicPostsByUser: async () => [
				{
					postId: 'p-1',
					threadId: 't-1',
					threadRef: '1-welcome',
					threadTitle: 'Welcome to Pluxum',
					body: 'Hello forum!',
					bodyHtml: '<p>Hello forum!</p>',
					createdAt: '2026-12-01T00:00:00.000Z',
				},
			],
			listCategories: async () => CATEGORIES,
			listRecentThreads: async () => ({ items: THREADS, page: 1, pageSize: 50, total: 1 }),
			getThread: async () => Result.ok(DETAIL),
		}
		return used as ForumService
	}
}

class FakeApi extends definePlugin({ id: 'fake-api', provides: 'api' }) {
	override setup(): ApiService {
		const used: Partial<ApiService> = {
			registerExtAction: (action) => {
				actions.set(action.action, action as unknown as Action)
				return () => {}
			},
			registerExtFile: (contribution) => {
				fileHandler = contribution
				return () => {
					fileHandler = undefined
				}
			},
		}
		return used as ApiService
	}
}

async function parsed(schema: Action['input'], value: unknown): Promise<unknown> {
	const result = await schema['~standard'].validate(value)
	if (result.issues) throw new Error(result.issues[0]?.message ?? 'invalid')
	return result.value
}

async function call<T>(principal: Principal, name: string, input: unknown = {}) {
	const action = actions.get(name)
	if (!action) throw new Error(`No action "${name}"`)
	const result = await action.handle({
		principal,
		input: await parsed(action.input, input),
		signal: new AbortController().signal,
	})
	return result.isOk()
		? { value: (await parsed(action.output, result.value)) as T }
		: { code: result.error.code }
}

beforeEach(async () => {
	actions = new Map()
	fileHandler = undefined
	harness = await createTestRuntime()
	harness.register(FakeForum)
	harness.register(FakeApi)
	harness.register(ExportPlugin)
	await harness.runtime.startAll()
})

afterEach(() => harness.close())

test('exports personal data as JSON and Markdown, restricting file downloads to the owner', async () => {
	const jsonRes = await call<ExportPrepareResult>(alice, 'prepare', {
		scope: 'self',
		format: 'json',
	})
	expect(jsonRes.value?.filename).toMatch(/^pluxum-demo-my-data-\d{4}-\d{2}-\d{2}\.json$/)

	// Bob cannot download Alice's export
	const forbidden = await fileHandler!.read({ principal: bob, fileId: jsonRes.value!.fileId })
	expect(forbidden.isErr() && forbidden.error.code).toBe('forbidden')

	// Alice downloads her own JSON export
	const downloaded = await fileHandler!.read({ principal: alice, fileId: jsonRes.value!.fileId })
	expect(downloaded.isOk()).toBe(true)
	if (downloaded.isOk() && downloaded.value !== 'not_modified') {
		const text = new TextDecoder().decode(downloaded.value.body as Uint8Array)
		const parsedJson = JSON.parse(text)
		expect(parsedJson.schema).toBe('pluxum.export.self.v1')
		expect(parsedJson.posts).toHaveLength(1)
		expect(parsedJson.posts[0].body).toBe('Hello forum!')
	}

	// Markdown export works too
	const mdRes = await call<ExportPrepareResult>(alice, 'prepare', {
		scope: 'self',
		format: 'markdown',
	})
	const mdFile = await fileHandler!.read({ principal: alice, fileId: mdRes.value!.fileId })
	expect(mdFile.isOk()).toBe(true)
	if (mdFile.isOk() && mdFile.value !== 'not_modified') {
		const md = new TextDecoder().decode(mdFile.value.body as Uint8Array)
		expect(md).toContain('# Pluxum Demo — Personal Export')
		expect(md).toContain('Hello forum!')
	}

	// Removing Alice removes her pending exports
	await removeUser(alice.userId!)
	const gone = await fileHandler!.read({ principal: alice, fileId: jsonRes.value!.fileId })
	expect(gone.isErr() && gone.error.code).toBe('not_found')
})

test('requires export.site permission for full-site exports', async () => {
	expect(await call(alice, 'prepare', { scope: 'site', format: 'json' })).toEqual({
		code: 'forbidden',
	})

	const siteRes = await call<ExportPrepareResult>(admin, 'prepare', {
		scope: 'site',
		format: 'markdown',
	})
	const file = await fileHandler!.read({ principal: admin, fileId: siteRes.value!.fileId })
	expect(file.isOk()).toBe(true)
	if (file.isOk() && file.value !== 'not_modified') {
		const md = new TextDecoder().decode(file.value.body as Uint8Array)
		expect(md).toContain('# Pluxum Demo — Public Site Export')
		expect(md).toContain('Welcome to Pluxum')
		expect(md).toContain('Hello forum!')
	}
})
