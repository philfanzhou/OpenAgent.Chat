import { describe, expect, it } from 'vitest'
import {
  INLINE_HTML_MAX_HEIGHT,
  INLINE_HTML_MIN_HEIGHT,
  clampInlineHtmlHeight,
  downloadableFiles,
  inlineHtmlFiles,
  isInlinableHtmlFile,
  parseInlineHtmlHeight,
} from './inlineHtml'
import type { ConversationMessage, MessageFile } from './conversation'

function file(partial: Partial<MessageFile> & { fileName: string }): MessageFile {
  return { fileId: 'f-' + partial.fileName, mediaType: 'application/octet-stream', length: 1024, ...partial }
}

function message(files: MessageFile[]): ConversationMessage {
  return { messageId: 'm-1', sequence: 1, role: 'assistant', content: '', timestamp: '2026-12-15T00:00:00.000Z', files } as ConversationMessage
}

describe('inlineHtml', () => {
  it('inlines text/html files and .html/.htm text/plain files with a fileId', () => {
    expect(isInlinableHtmlFile(file({ fileName: 'report.html', mediaType: 'text/html' }))).toBe(true)
    expect(isInlinableHtmlFile(file({ fileName: 'report.HTML', mediaType: 'text/plain' }))).toBe(true)
    expect(isInlinableHtmlFile(file({ fileName: 'report.htm', mediaType: 'text/plain' }))).toBe(true)
  })

  it('does not inline files without a fileId or non-HTML types', () => {
    expect(isInlinableHtmlFile(file({ fileName: 'report.html', mediaType: 'text/html', fileId: undefined }))).toBe(false)
    expect(isInlinableHtmlFile(file({ fileName: 'report.md', mediaType: 'text/markdown' }))).toBe(false)
    expect(isInlinableHtmlFile(file({ fileName: 'chart.png', mediaType: 'image/png' }))).toBe(false)
    expect(isInlinableHtmlFile(file({ fileName: 'notes.txt', mediaType: 'text/plain' }))).toBe(false)
  })

  it('splits a message into inline HTML and downloadable files, preserving order', () => {
    const chart = file({ fileName: 'chart.html', mediaType: 'text/html' })
    const doc = file({ fileName: 'report.md', mediaType: 'text/markdown' })
    const sheet = file({ fileName: 'data.xlsx', mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    const report = file({ fileName: 'report.html', mediaType: 'text/html' })

    const msg = message([chart, doc, sheet, report])
    expect(inlineHtmlFiles(msg).map(item => item.fileName)).toEqual(['chart.html', 'report.html'])
    expect(downloadableFiles(msg).map(item => item.fileName)).toEqual(['report.md', 'data.xlsx'])
  })

  it('handles messages without files', () => {
    const msg = message([])
    expect(inlineHtmlFiles(msg)).toEqual([])
    expect(downloadableFiles(msg)).toEqual([])
  })

  it('parses a well-formed height message', () => {
    expect(parseInlineHtmlHeight({ source: 'openagent.inline-html', type: 'height', height: 812.4 })).toBe(813)
  })

  it('ignores messages of other shapes or origins', () => {
    expect(parseInlineHtmlHeight(undefined)).toBeUndefined()
    expect(parseInlineHtmlHeight('height: 500')).toBeUndefined()
    expect(parseInlineHtmlHeight({ source: 'other', type: 'height', height: 500 })).toBeUndefined()
    expect(parseInlineHtmlHeight({ source: 'openagent.inline-html', type: 'resize', height: 500 })).toBeUndefined()
    expect(parseInlineHtmlHeight({ source: 'openagent.inline-html', type: 'height', height: '500' })).toBeUndefined()
    expect(parseInlineHtmlHeight({ source: 'openagent.inline-html', type: 'height', height: NaN })).toBeUndefined()
    expect(parseInlineHtmlHeight({ source: 'openagent.inline-html', type: 'height', height: 0 })).toBeUndefined()
  })

  it('clamps reported height to a sane range', () => {
    expect(clampInlineHtmlHeight(10)).toBe(INLINE_HTML_MIN_HEIGHT)
    expect(clampInlineHtmlHeight(99999)).toBe(INLINE_HTML_MAX_HEIGHT)
    expect(clampInlineHtmlHeight(600)).toBe(600)
  })
})
