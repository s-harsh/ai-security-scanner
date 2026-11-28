import { NextResponse } from 'next/server'
import path from 'path'
import { v4 as uuidv4 } from 'uuid'
import SecurityScanner from '@/server/scanner/SecurityScanner'
import FileProcessor, { validateRepoUrl } from '@/server/utils/FileProcessor'
import { checkRateLimit, getClientIp } from '@/lib/rateLimit'
import type { ScanResult, SecurityIssue } from '@/types'

export const runtime = 'nodejs'

// See app/api/scan/upload/route.ts for why 60 is the safe maxDuration value.
export const maxDuration = 60

export async function POST(request: Request) {
  const ip = getClientIp(request)
  if (!checkRateLimit(ip)) {
    return NextResponse.json(
      { success: false, error: 'Too many scan requests from this IP, please try again later.' },
      { status: 429 }
    )
  }

  let clonedPath: string | null = null

  try {
    const body = await request.json().catch(() => ({}))
    const { url } = body as { url?: string }

    if (!url) {
      return NextResponse.json(
        { success: false, error: 'Repository URL is required' },
        { status: 400 }
      )
    }

    // Validate up front (https-only + host allowlist) — the RCE/SSRF guard
    // from the earlier security fix — so bad input is rejected with a clear
    // 400 before any network call happens. cloneRepository() below also
    // re-validates internally, so this gate can never be bypassed.
    try {
      validateRepoUrl(url)
    } catch (validationError: any) {
      return NextResponse.json(
        { success: false, error: validationError.message },
        { status: 400 }
      )
    }

    const scanId = uuidv4()
    const startTime = Date.now()

    const scanner = new SecurityScanner()
    const fileProcessor = new FileProcessor()

    clonedPath = await fileProcessor.cloneRepository(url)
    const pluginInfo = await fileProcessor.getPluginInfo(clonedPath)
    const issues = (await scanner.scanDirectory(clonedPath)) as SecurityIssue[]

    const result: ScanResult = {
      id: scanId,
      pluginName: pluginInfo.name || path.basename(url, '.git'),
      pluginVersion: pluginInfo.version,
      scanDate: new Date().toISOString(),
      totalIssues: issues.length,
      criticalIssues: issues.filter((i: any) => i.severity === 'critical').length,
      highIssues: issues.filter((i: any) => i.severity === 'high').length,
      mediumIssues: issues.filter((i: any) => i.severity === 'medium').length,
      lowIssues: issues.filter((i: any) => i.severity === 'low').length,
      infoIssues: issues.filter((i: any) => i.severity === 'info').length,
      issues,
      scanDuration: Date.now() - startTime,
      status: 'completed',
    }

    return NextResponse.json({ success: true, data: result })
  } catch (error: any) {
    console.error('Repository scan error:', error)
    return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  } finally {
    if (clonedPath) {
      const fileProcessor = new FileProcessor()
      await fileProcessor.cleanup(clonedPath)
    }
  }
}
