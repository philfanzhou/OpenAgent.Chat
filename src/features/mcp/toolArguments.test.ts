import { describe, expect, it } from 'vitest'
import { argumentFields, argumentsFromFields, fieldsFromArguments } from './toolArguments'

const fields = argumentFields({
  required: ['query', 'count'],
  properties: {
    query: { type: 'string' }, count: { type: 'integer' }, score: { type: 'number' },
    stream: { type: 'boolean' }, filter: { type: 'object' }, tags: { type: 'array' },
    none: { type: 'null' }, extra: {},
  },
})

describe('MCP trial arguments', () => {
  it('orders required names first, including names with no property schema', () => {
    expect(argumentFields(null)).toEqual([])
    expect(argumentFields({
      required: ['missing', 'id', 'missing'],
      properties: { optional: null, id: { type: 'integer' } },
    })).toEqual([
      { name: 'missing', required: true, type: 'json' },
      { name: 'id', required: true, type: 'integer' },
      { name: 'optional', required: false, type: 'json' },
    ])
  })

  it('keeps incomplete drafts editable without inventing required values', () => {
    expect(argumentsFromFields(fields, { query: '', count: '', stream: '  ' })).toBe('{}')
    // 清空 Element Plus 的布尔选择器时可能留下值为 undefined 的自有属性。
    expect(argumentsFromFields(fields, Object.assign(Object.create(null), { stream: undefined }))).toBe('{}')
    const values = fieldsFromArguments(fields, '{"query":"  "}')
    expect(Object.getPrototypeOf(values)).toBeNull()
    expect(values).toEqual({ query: '  ' })
    expect(argumentsFromFields(fields, values)).toBe(JSON.stringify({ query: '  ' }, null, 2))
  })

  it('round trips typed values including false, zero, null, nested JSON and literal strings', () => {
    const values = {
      query: '  "false"\n', count: '0', score: '-1.5', stream: 'false', filter: '{"a":[null,1]}',
      tags: '["a",":b"]', none: 'null', extra: '""',
    }
    const text = argumentsFromFields(fields, values)
    expect(JSON.parse(text)).toEqual({
      query: values.query, count: 0, score: -1.5, stream: false, filter: { a: [null, 1] },
      tags: ['a', ':b'], none: null, extra: '',
    })
    expect(fieldsFromArguments(fields, text)).toEqual(values)
  })

  it('treats prototype names as data and never reads inherited values', () => {
    const special = argumentFields({
      required: ['toString'], properties: { ['__proto__']: { type: 'string' }, constructor: { type: 'boolean' } },
    })
    expect(argumentsFromFields(special, {})).toBe('{}')
    const text = '{"__proto__":"value","constructor":true,"toString":7}'
    const values = fieldsFromArguments(special, text)
    expect(Object.getPrototypeOf(values)).toBeNull()
    expect(values.__proto__).toBe('value')
    expect(JSON.parse(argumentsFromFields(special, values))).toEqual(JSON.parse(text))
  })

  it.each([
    ['count', '2.3'], ['count', '9007199254740993'], ['score', '1e999'], ['stream', '0'], ['none', 'false'],
    ['filter', 'null'], ['filter', '[]'], ['tags', '{}'], ['extra', '{"x":1e999}'], ['extra', 'secret-input'],
  ])('rejects invalid %s without echoing the value', (name, value) => {
    const convert = () => argumentsFromFields(fields, { [name]: value })
    expect(convert).toThrow(`参数「${name}」`)
    expect(convert).not.toThrow(value)
  })

  it.each(['[]', 'null', '{"private":"secret"}', '{"query":""}', '{"query":false}', '{"score":1e999}', '{secret',
    '{"query":"secret","query":"replacement"}', '{"filter":{"a":1,"a":2}}'])(
    'stays in JSON mode when the form cannot restore every argument', text => {
      const convert = () => fieldsFromArguments(fields, text)
      expect(convert).toThrow('继续使用 JSON 模式')
      expect(convert).not.toThrow('secret')
    },
  )
})
