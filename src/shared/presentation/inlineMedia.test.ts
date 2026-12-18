import { describe, expect, it } from 'vitest'
import { inlineMediaKind, isInlineAudioFile, isInlineImageFile, isInlineMediaFile } from './inlineMedia'

describe('inline media classification', () => {
  it('treats image/* and common image extensions as inline images', () => {
    expect(isInlineImageFile({ fileId: '1', fileName: 'a.jpg', mediaType: 'image/jpeg' })).toBe(true)
    expect(isInlineImageFile({ fileId: '2', fileName: 'render.PNG', mediaType: 'application/octet-stream' })).toBe(true)
    expect(isInlineImageFile({ fileId: '3', fileName: 'x.svg', mediaType: 'image/svg+xml' })).toBe(true)
    expect(isInlineImageFile({ fileId: '4', fileName: 'x.pdf', mediaType: 'application/pdf' })).toBe(false)
  })

  it('treats audio/* and mp3/wav/ogg/m4a as inline audio even with a generic media type', () => {
    expect(isInlineAudioFile({ fileId: '1', fileName: 'tts.mp3', mediaType: 'audio/mpeg' })).toBe(true)
    expect(isInlineAudioFile({ fileId: '2', fileName: 'voice.WAV', mediaType: 'application/octet-stream' })).toBe(true)
    expect(isInlineAudioFile({ fileId: '3', fileName: 'a.m4a', mediaType: 'audio/mp4' })).toBe(true)
    expect(isInlineAudioFile({ fileId: '4', fileName: 'v.mp4', mediaType: 'video/mp4' })).toBe(false)
    expect(isInlineAudioFile({ fileId: '5', fileName: 'note.mp3.txt', mediaType: 'text/plain' })).toBe(false)
  })

  it('requires a fileId (nothing to render for an un-uploaded file)', () => {
    expect(isInlineMediaFile({ fileName: 'a.png', mediaType: 'image/png' })).toBe(false)
    expect(isInlineMediaFile({ fileName: 'a.mp3', mediaType: 'audio/mpeg' })).toBe(false)
  })

  it('reports the kind and null for non-media', () => {
    expect(inlineMediaKind({ fileId: '1', fileName: 'a.png', mediaType: 'image/png' })).toBe('image')
    expect(inlineMediaKind({ fileId: '2', fileName: 'a.mp3', mediaType: 'audio/mpeg' })).toBe('audio')
    expect(inlineMediaKind({ fileId: '3', fileName: 'a.html', mediaType: 'text/html' })).toBeNull()
  })
})
