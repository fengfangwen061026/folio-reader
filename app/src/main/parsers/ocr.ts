import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

export interface OcrLine {
  page: number
  text: string
  x: number
  y: number
  width: number
  height: number
  confidence: number
}

const execFileAsync = promisify(execFile)
const helperDir = join(tmpdir(), 'bilingual-reader-ocr')
const sourcePath = join(helperDir, 'VisionOCR-v2.swift')
const binaryPath = join(helperDir, 'VisionOCR-v2')

/**
 * macOS Vision is used as a zero-dependency OCR fallback for scanned PDFs.
 * Vision returns normalized boxes with a bottom-left origin, so the values
 * are already in the same coordinate system as pdfjs text items after scaling
 * by the PDF page size.
 */
const visionSource = String.raw`
import Foundation
import Vision
import PDFKit
import CoreGraphics
import AppKit

struct Item: Codable {
  let page: Int
  let text: String
  let x: Double
  let y: Double
  let width: Double
  let height: Double
  let confidence: Double
}

let args = CommandLine.arguments
guard args.count >= 2, let document = PDFDocument(url: URL(fileURLWithPath: args[1])) else {
  fputs("invalid PDF path\n", stderr)
  exit(2)
}

var items: [Item] = []
for pageIndex in 0..<document.pageCount {
  guard let page = document.page(at: pageIndex) else { continue }
  let bounds = page.bounds(for: .mediaBox)
  // PDFPage.thumbnail applies PDF rotation/crop-box transforms correctly.
  // Rendering with a hand-written y-flip mirrors many embedded slide images,
  // which makes Vision return reversed strings and lose small labels.
  let renderScale = 4.0
  let image = page.thumbnail(
    of: NSSize(width: bounds.width * renderScale, height: bounds.height * renderScale),
    for: .mediaBox
  )
  guard let cgImage = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { continue }

  let semaphore = DispatchSemaphore(value: 0)
  let request = VNRecognizeTextRequest { request, _ in
    if let observations = request.results as? [VNRecognizedTextObservation] {
      for observation in observations {
        guard let candidate = observation.topCandidates(1).first else { continue }
        let box = observation.boundingBox
        let text = candidate.string.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { continue }
        items.append(Item(
          page: pageIndex + 1,
          text: text,
          x: Double(box.origin.x) * Double(bounds.width),
          y: Double(box.origin.y) * Double(bounds.height),
          width: Double(box.size.width) * Double(bounds.width),
          height: Double(box.size.height) * Double(bounds.height),
          confidence: Double(candidate.confidence)
        ))
      }
    }
    semaphore.signal()
  }
  request.recognitionLevel = .accurate
  request.usesLanguageCorrection = true
  request.recognitionLanguages = ["en-US", "zh-Hans"]
  request.minimumTextHeight = 0.003
  do {
    try VNImageRequestHandler(cgImage: cgImage, options: [:]).perform([request])
  } catch {
    semaphore.signal()
  }
  semaphore.wait()
}

let encoder = JSONEncoder()
encoder.outputFormatting = [.withoutEscapingSlashes]
FileHandle.standardOutput.write((try! encoder.encode(items)) + Data([10]))
`

async function ensureVisionHelper(): Promise<string | null> {
  if (process.platform !== 'darwin') return null
  if (existsSync(binaryPath)) return binaryPath
  mkdirSync(helperDir, { recursive: true })
  writeFileSync(sourcePath, visionSource, 'utf8')
  try {
    await execFileAsync('swiftc', [sourcePath, '-O', '-o', binaryPath], { timeout: 120_000, maxBuffer: 2 * 1024 * 1024 })
    return binaryPath
  } catch (err) {
    console.warn('[ocr] macOS Vision helper 编译失败，将保留原 PDF 页面:', err)
    return null
  }
}

/** Run Vision once for the whole document; an unavailable OCR runtime is non-fatal. */
export async function extractOcrLines(pdfPath: string): Promise<OcrLine[]> {
  const helper = await ensureVisionHelper()
  if (!helper) return []
  try {
    const result = await execFileAsync(helper, [pdfPath], { timeout: 15 * 60_000, maxBuffer: 64 * 1024 * 1024 })
    const parsed = JSON.parse(result.stdout) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((v): v is OcrLine => {
      if (!v || typeof v !== 'object') return false
      const x = v as Record<string, unknown>
      return typeof x.page === 'number' && typeof x.text === 'string' &&
        typeof x.x === 'number' && typeof x.y === 'number' &&
        typeof x.width === 'number' && typeof x.height === 'number'
    })
  } catch (err) {
    console.warn('[ocr] Vision OCR 失败，将保留原 PDF 页面:', err)
    return []
  }
}
