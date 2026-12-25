import { describe, expect, it } from 'vitest'
import { isOfficeFile, isPdfFile } from './fileMedia'

describe('fileMedia · pdf / office', () => {
  it('treats application/pdf as previewable pdf', () => {
    expect(isPdfFile('application/pdf', 'a.pdf')).toBe(true)
    expect(isPdfFile('application/pdf', 'a')).toBe(true)
  })

  it('falls back to the .pdf extension when the type is a generic binary', () => {
    expect(isPdfFile('application/octet-stream', 'report.PDF')).toBe(true)
    expect(isPdfFile('application/octet-stream', 'report.bin')).toBe(false)
  })

  it('does not confuse pdf with html/text', () => {
    expect(isPdfFile('text/html', 'a.html')).toBe(false)
    expect(isPdfFile('text/plain', 'a.txt')).toBe(false)
    expect(isPdfFile('image/png', 'a.png')).toBe(false)
  })

  it('recognises Office documents by media type and by extension fallback', () => {
    expect(isOfficeFile('application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'a.docx')).toBe(true)
    expect(isOfficeFile('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'a.xlsx')).toBe(true)
    expect(isOfficeFile('application/vnd.openxmlformats-officedocument.presentationml.presentation', 'a.pptx')).toBe(true)
    expect(isOfficeFile('application/msword', 'a.doc')).toBe(true)
    expect(isOfficeFile('application/vnd.ms-excel', 'a.xls')).toBe(true)
    expect(isOfficeFile('application/vnd.oasis.opendocument.text', 'a.odt')).toBe(true)
    expect(isOfficeFile('application/octet-stream', 'notes.DOCX')).toBe(true)
  })

  it('keeps pdf out of the office set and vice versa', () => {
    expect(isOfficeFile('application/pdf', 'a.pdf')).toBe(false)
    expect(isPdfFile('application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'a.docx')).toBe(false)
  })

  it('does not flag plain text, markdown, json or images as office', () => {
    expect(isOfficeFile('text/plain', 'a.txt')).toBe(false)
    expect(isOfficeFile('text/markdown', 'a.md')).toBe(false)
    expect(isOfficeFile('application/json', 'a.json')).toBe(false)
    expect(isOfficeFile('image/jpeg', 'a.jpg')).toBe(false)
    expect(isOfficeFile('application/octet-stream', 'a.zip')).toBe(false)
  })
})
