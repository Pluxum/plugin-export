import { z } from 'zod'

export const ExportInfo = z.object({
	canSelf: z.boolean(),
	canSite: z.boolean(),
	maxSiteThreads: z.number().int(),
	maxUserPosts: z.number().int(),
	linkTtlMinutes: z.number().int(),
})
export type ExportInfo = z.infer<typeof ExportInfo>

export const ExportPrepareResult = z.object({
	fileId: z.string(),
	filename: z.string(),
	bytes: z.number().int(),
	downloadUrl: z.string(),
	expiresAt: z.string(),
	scope: z.enum(['self', 'site']),
	format: z.enum(['json', 'markdown']),
})
export type ExportPrepareResult = z.infer<typeof ExportPrepareResult>
