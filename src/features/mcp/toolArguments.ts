import type { InputSchema } from './toolCatalog'

export type ArgumentField = { name: string; type: string; required: boolean }

export function argumentFields(schema: InputSchema | null): ArgumentField[] {
  const properties = schema?.properties ?? {}
  const required = new Set(schema?.required?.filter(name => typeof name === 'string'))
  const names = new Set([...required, ...Object.keys(properties)])
  return [...names].map(name => ({
    name, required: required.has(name),
    type: (Object.hasOwn(properties, name) && properties[name]?.type) || 'json',
  }))
}

export function matchesArgumentType(type: string, value: unknown): boolean {
  if (type === 'integer') return Number.isSafeInteger(value)
  if (type === 'number') return Number.isFinite(value)
  return type === 'json' || type === (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value)
}

const expected = new Map(Object.entries({
  integer: '整数', number: '数字', boolean: 'true 或 false', null: 'null', object: 'JSON 对象', array: 'JSON 数组',
}))

// 避免在切换编辑方式时静默舍入整数、把 Infinity 改为 null 或丢掉重名属性。
export function readJson(text: string): unknown {
  let properties = 0
  const result = JSON.parse(text, (_, value) => {
    if (typeof value === 'number' && (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))) {
      throw new Error('数字超出可表示范围')
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) properties += Object.keys(value).length
    return value
  })
  // 合法 JSON 中每个字符串外的冒号对应一个属性。解析后属性变少说明有重名。
  if (text.replace(/"(?:[^"\\]|\\.)*"/g, '').split(':').length !== properties + 1) throw new Error('JSON 属性重名')
  return result
}

export function argumentsFromFields(fields: ArgumentField[], values: Record<string, string>): string {
  const args: Record<string, unknown> = Object.create(null)
  for (const { name, type } of fields) {
    if (!Object.hasOwn(values, name)) continue
    const text = values[name]
    if (!text || (type !== 'string' && !text.trim())) continue
    try {
      const value = type === 'string' ? text : readJson(text)
      if (!matchesArgumentType(type, value)) throw new Error()
      args[name] = value
    } catch {
      throw new Error(`参数「${name}」应为${expected.get(type) ?? '有效的 JSON 值'}。`)
    }
  }
  return JSON.stringify(args, null, 2)
}

export function fieldsFromArguments(fields: ArgumentField[], text: string): Record<string, string> {
  const values: Record<string, string> = Object.create(null)
  const types = new Map(fields.map(field => [field.name, field.type]))
  try {
    const args = readJson(text)
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error()
    for (const [name, value] of Object.entries(args)) {
      const type = types.get(name)
      // 表单里的空字符串表示未提供，不能把显式传入的空字符串悄悄删掉。
      if (!type || !matchesArgumentType(type, value) || (type === 'string' && value === '')) throw new Error()
      values[name] = type === 'string' ? value : JSON.stringify(value)
    }
    return values
  } catch {
    throw new Error('当前参数无法完整转换为表单，请继续使用 JSON 模式。')
  }
}
