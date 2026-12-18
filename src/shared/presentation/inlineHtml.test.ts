import { describe, expect, it } from 'vitest'
import {
  INLINE_HTML_DEFAULT_HEIGHT,
  INLINE_HTML_MAX_HEIGHT,
  INLINE_HTML_MIN_HEIGHT,
  clampInlineHtmlHeight,
  isInlineHtmlFile,
  parseInlineHtmlHeight,
  partitionAssistantFiles,
} from './inlineHtml'

describe('isInlineHtmlFile', () => {
  it('accepts text/html and .html/.htm text files that have a fileId', () => {
    expect(isInlineHtmlFile({ fileId: 'a', fileName: 'NVDA_dcf.html', mediaType: 'text/html' })).toBe(true)
    expect(isInlineHtmlFile({ fileId: 'b', fileName: 'report.htm', mediaType: 'text/plain' })).toBe(true)
  })

  it('rejects other media types, extensions and files without a fileId', () => {
    expect(isInlineHtmlFile({ fileId: 'c', fileName: 'report.pdf', mediaType: 'application/pdf' })).toBe(false)
    expect(isInlineHtmlFile({ fileId: 'd', fileName: 'notes.txt', mediaType: 'text/plain' })).toBe(false)
    expect(isInlineHtmlFile({ fileId: '', fileName: 'report.html', mediaType: 'text/html' })).toBe(false)
  })
})

describe('parseInlineHtmlHeight', () => {
  it('accepts the height protocol and clamps to the allowed range', () => {
    expect(parseInlineHtmlHeight({ source: 'openagent.inline-html', type: 'height', height: 1431.2 })).toBe(1432)
    expect(parseInlineHtmlHeight({ source: 'openagent.inline-html', type: 'height', height: 10 })).toBe(INLINE_HTML_MIN_HEIGHT)
    expect(parseInlineHtmlHeight({ source: 'openagent.inline-html', type: 'height', height: 99999 })).toBe(INLINE_HTML_MAX_HEIGHT)
    expect(clampInlineHtmlHeight(300)).toBe(300)
    expect(INLINE_HTML_DEFAULT_HEIGHT).toBeGreaterThan(INLINE_HTML_MIN_HEIGHT)
  })

  it('ignores foreign or malformed messages', () => {
    expect(parseInlineHtmlHeight({ source: 'other', type: 'height', height: 300 })).toBeNull()
    expect(parseInlineHtmlHeight({ source: 'openagent.inline-html', type: 'resize', height: 300 })).toBeNull()
    expect(parseInlineHtmlHeight({ source: 'openagent.inline-html', type: 'height', height: '300' })).toBeNull()
    expect(parseInlineHtmlHeight({ source: 'openagent.inline-html', type: 'height', height: Number.NaN })).toBeNull()
    expect(parseInlineHtmlHeight(null)).toBeNull()
    expect(parseInlineHtmlHeight('openagent.inline-html')).toBeNull()
  })
})

describe('partitionAssistantFiles', () => {
  it('splits inline html and inline media from downloadable cards so nothing shows twice', () => {
    const html = { fileId: '1', fileName: 'a.html', mediaType: 'text/html' }
    const png = { fileId: '2', fileName: 'b.png', mediaType: 'image/png' }
    const pdf = { fileId: '3', fileName: 'c.pdf', mediaType: 'application/pdf' }
    const mp3 = { fileId: '4', fileName: 'd.mp3', mediaType: 'application/octet-stream' }
    const { inlineHtml, inlineMedia, downloads } = partitionAssistantFiles([html, png, pdf, mp3])
    expect(inlineHtml).toEqual([html])
    expect(inlineMedia).toEqual([png, mp3])
    expect(downloads).toEqual([pdf])
    expect(partitionAssistantFiles(undefined)).toEqual({ inlineHtml: [], inlineMedia: [], downloads: [] })
  })
})
