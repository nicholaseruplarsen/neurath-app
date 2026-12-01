const POST = '[a-z0-9][a-z0-9_-]*(?:\\/[a-z0-9][a-z0-9_-]*)+'
const CODE_POST = new RegExp(`^\`(${POST})\`$`)
const FENCE = /(^ {0,3}(?:```|~~~)[^\n]*\n[\s\S]*?(?:^ {0,3}(?:```|~~~)[ \t]*$|(?![\s\S])))/m
const LINKS_CODE = /(!?\[[^\]\n]*\]\([^)\n]*\)|`[^`\n]+`)/
const HAS = /`[a-z0-9][a-z0-9_-]*\//

export function linkPostIds(text: string): string {
  if (!HAS.test(text)) return text
  return text
    .split(FENCE)
    .map((part, i) => (i % 2 === 1 || !HAS.test(part) ? part : linkPart(part)))
    .join('')
}

function linkPart(text: string): string {
  return text
    .split(LINKS_CODE)
    .map((piece, i) => {
      if (i % 2 === 0) return piece
      const m = CODE_POST.exec(piece)
      return m ? `[${piece}](#post:${m[1]})` : piece
    })
    .join('')
}

export function postHref(href: string | undefined): string | null {
  const m = new RegExp(`^#post:(${POST})$`).exec(href ?? '')
  return m ? m[1] : null
}
