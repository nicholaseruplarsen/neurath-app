export function formatToolText(text: string): string {
  try { return JSON.stringify(JSON.parse(text), null, 2) } catch { return text }
}

export function closeFences(text: string): string {
  const fences = text.match(/^ {0,3}(```|~~~)/gm) ?? []
  return fences.length % 2 ? `${text}\n${fences[fences.length - 1].trim()}` : text
}

const CODE = /(^ {0,3}(?:```|~~~)[^\n]*\n[\s\S]*?(?:^ {0,3}(?:```|~~~)[ \t]*$|(?![\s\S]))|`+[^`\n]*?`+)/m

export function prepareMath(text: string, streaming = false): string {
  const parts = text.split(CODE)
  let out = parts.map((part, i) => (i % 2 === 1 ? part : dollars(brackets(part)))).join('')
  if (streaming) {
    const outside = out.split(CODE).filter((_, i) => i % 2 === 0).join('')
    if ((outside.match(/(?<!\\)\$\$/g) ?? []).length % 2 === 1) {
      const at = out.lastIndexOf('$$')
      const tex = out.slice(at + 2).replace(/^\n+/, '').replace(/`{3,}/g, '``')
      out = `${out.slice(0, at)}\n\`\`\`tex\n${tex}\n\`\`\`\n`
    }
  }
  return out
}

function brackets(s: string): string {
  return s
    .replace(/^[ \t]*\$\$(?!\$)([^\n]+?)\$\$[ \t]*$/gm, (_m, tex: string) => `$$\n${tex.trim()}\n$$`)
    .replace(/(?<!\\)\\\[([\s\S]+?)(?<!\\)\\\]/g, (_m, tex: string) => `\n$$\n${tex.trim()}\n$$\n`)
    .replace(/(?<!\\)\\\(([^\n]+?)(?<!\\)\\\)/g, (_m, tex: string) => `$$${tex.trim()}$$`)
}

function dollars(s: string): string {
  let out = ''
  let i = 0
  while (i < s.length) {
    const ch = s[i]
    if (ch === '\\') {
      out += s.slice(i, i + 2)
      i += 2
      continue
    }
    if (ch !== '$') {
      out += ch
      i++
      continue
    }
    if (s[i + 1] === '$') {
      const end = s.indexOf('$$', i + 2)
      if (end < 0) {
        out += s.slice(i)
        break
      }
      out += s.slice(i, end + 2)
      i = end + 2
      continue
    }
    let close = -1
    if (s[i + 1] && !/\s/.test(s[i + 1])) {
      for (let j = i + 1; j < s.length && s[j] !== '\n'; j++) {
        if (s[j] === '\\') {
          j++
          continue
        }
        if (s[j] === '$' && !/\s/.test(s[j - 1]) && !/\d/.test(s[j + 1] ?? '') && s[j + 1] !== '$') {
          close = j
          break
        }
      }
    }
    if (close < 0) {
      out += '\\$'
      i++
    } else {
      out += s.slice(i, close + 1)
      i = close + 1
    }
  }
  return out
}
