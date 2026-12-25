const FRONT_MATTER_DELIMITER = '---'

/**
 * Parse a SKILL.md document with a `---` front matter block into its trimmed
 * name, description and body. Returns null when the front matter is missing or
 * either field is empty.
 */
export function parseSkillMarkdown(markdown: string): { name: string; description: string; body: string } | null {
  const lines = markdown.replace(/^\uFEFF/, '').split(/\r?\n/)
  if (lines[0]?.trim() !== FRONT_MATTER_DELIMITER) return null
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === FRONT_MATTER_DELIMITER)
  if (end < 0) return null
  const values = new Map<string, string>()
  for (const line of lines.slice(1, end)) {
    const separator = line.indexOf(':')
    if (separator > 0) values.set(line.slice(0, separator).trim().toLowerCase(), line.slice(separator + 1).trim().replace(/^['"]|['"]$/g, ''))
  }
  const name = values.get('name')?.trim() || ''
  const description = values.get('description')?.trim() || ''
  return name && description ? { name, description, body: lines.slice(end + 1).join('\n').replace(/^\n/, '') } : null
}

/**
 * Compose a SKILL.md document from the trimmed name and description wrapped in
 * a `---` front matter block, followed by the instructions body.
 */
export function composeSkillMarkdown(name: string, description: string, instructions: string): string {
  return `${FRONT_MATTER_DELIMITER}\nname: ${name.trim()}\ndescription: ${description.trim()}\n${FRONT_MATTER_DELIMITER}\n\n${instructions}`
}

/** The simplified editor cannot represent metadata.version, comments or multiline YAML. */
export function hasExtraFrontMatter(markdown: string): boolean {
  const lines = markdown.split(/\r?\n/)
  const end = lines.findIndex((line, i) => i > 0 && line.trim() === FRONT_MATTER_DELIMITER)
  return lines.slice(1, end).some(line => line.trim() && !/^(name|description)\s*:/i.test(line))
}
