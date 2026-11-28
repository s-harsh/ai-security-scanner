import { NextResponse } from 'next/server'
import os from 'os'
import path from 'path'
import fs from 'fs/promises'
import { v4 as uuidv4 } from 'uuid'
import SecurityScanner from '@/server/scanner/SecurityScanner'
import FileProcessor from '@/server/utils/FileProcessor'
import { checkRateLimit, getClientIp } from '@/lib/rateLimit'
import type { ScanResult, SecurityIssue } from '@/types'

// Run on the Node.js runtime (not Edge) — this handler uses fs, and
// FileProcessor/SecurityScanner depend on Node APIs.
export const runtime = 'nodejs'

// Raise the serverless function timeout for this route. 60s is the maximum
// duration allowed on Vercel's Hobby plan without any paid plan upgrade
// (Pro/Enterprise allow higher values, but 60 is the safe default that
// works regardless of which plan this project is deployed under).
export const maxDuration = 60

const MAX_FILE_SIZE = 50 * 1024 * 1024 // 50MB, same limit as the old multer config
const ALLOWED_EXTENSIONS = ['.zip', '.tar', '.gz', '.tgz']

export async function POST(request: Request) {
  const ip = getClientIp(request)
  if (!checkRateLimit(ip)) {
    return NextResponse.json(
      { success: false, error: 'Too many scan requests from this IP, please try again later.' },
      { status: 429 }
    )
  }

  let tempFilePath: string | null = null
  let extractedPath: string | null = null

  try {
    const formData = await request.formData()
    const file = formData.get('plugin')

    if (!file || !(file instanceof File)) {
      return NextResponse.json({ success: false, error: 'No file uploaded' }, { status: 400 })
    }

    const originalName = file.name || 'upload'
    const ext = path.extname(originalName).toLowerCase()

    if (!ALLOWED_EXTENSIONS.includes(ext) && file.type !== 'application/zip') {
      return NextResponse.json(
        { success: false, error: 'Only archive files are allowed' },
        { status: 400 }
      )
    }

    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json(
        { success: false, error: 'File exceeds the 50MB size limit' },
        { status: 400 }
      )
    }

    // Write the upload to the OS temp directory (the only writable location
    // in Vercel's serverless runtime), mirroring the old multer destination
    // but under os.tmpdir() instead of a path relative to __dirname.
    const uploadDir = path.join(os.tmpdir(), 'uploads')
    await fs.mkdir(uploadDir, { recursive: true })
    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`
    tempFilePath = path.join(uploadDir, `${uniqueSuffix}-${originalName}`)

    const arrayBuffer = await file.arrayBuffer()
    await fs.writeFile(tempFilePath, Buffer.from(arrayBuffer))

    const scanId = uuidv4()
    const startTime = Date.now()

    const scanner = new SecurityScanner()
    const fileProcessor = new FileProcessor()

    extractedPath = await fileProcessor.extractArchive(tempFilePath, originalName)
    const pluginInfo = await fileProcessor.getPluginInfo(extractedPath)
    const issues = (await scanner.scanDirectory(extractedPath)) as SecurityIssue[]

    const result: ScanResult = {
      id: scanId,
      pluginName: pluginInfo.name || path.basename(originalName, path.extname(originalName)),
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
    console.error('Upload scan error:', error)
    return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  } finally {
    // Best-effort cleanup regardless of success/failure.
    const fileProcessor = new FileProcessor()
    if (extractedPath) {
      await fileProcessor.cleanup(extractedPath)
    }
    if (tempFilePath) {
      await fs.unlink(tempFilePath).catch(() => {})
    }
  }
}
