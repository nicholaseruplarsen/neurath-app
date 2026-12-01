import { execFile } from 'node:child_process'
import { TEXT_INPUT_OFF, type TextInputPrefs } from '../shared/text-input'

export async function textInputPrefs(): Promise<TextInputPrefs> {
  if (process.platform !== 'darwin') return TEXT_INPUT_OFF
  const xml = await globalDefaults()
  if (!xml) return TEXT_INPUT_OFF
  const flag = (key: string) => flagIn(xml, key)
  const quotes = /<key>NSUserQuotesArray<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(xml)?.[1]
  const chars = [...(quotes ?? '').matchAll(/<string>([^<]*)<\/string>/g)].map((m) => m[1])
  return {
    period: flag('NSAutomaticPeriodSubstitutionEnabled'),
    quotes: flag('NSAutomaticQuoteSubstitutionEnabled'),
    dashes: flag('NSAutomaticDashSubstitutionEnabled'),
    quoteChars: chars.length === 4 && chars.every((c) => c.length === 1) ? (chars as TextInputPrefs['quoteChars']) : TEXT_INPUT_OFF.quoteChars
  }
}

function globalDefaults(): Promise<string> {
  return new Promise<string>((done) =>
    execFile('defaults', ['export', '-g', '-'], { timeout: 5000, maxBuffer: 64 << 20 }, (err, out) => done(err ? '' : out))
  )
}

function flagIn(xml: string, key: string): boolean {
  const m = new RegExp(`<key>${key}</key>\\s*<(?:(true|false)/>|integer>(\\d+)</integer>)`).exec(xml)
  return m ? m[1] === 'true' || (m[2] !== undefined && m[2] !== '0') : true
}

export async function systemTextFlags(): Promise<{ autocorrect: boolean; predictions: boolean }> {
  if (process.platform !== 'darwin') return { autocorrect: false, predictions: false }
  const xml = await globalDefaults()
  return { autocorrect: flagIn(xml, 'NSAutomaticSpellingCorrectionEnabled'), predictions: flagIn(xml, 'NSAutomaticInlinePredictionEnabled') }
}
