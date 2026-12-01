export interface TextInputPrefs {
  period: boolean
  quotes: boolean
  dashes: boolean
  quoteChars: [string, string, string, string]
}

export const TEXT_INPUT_OFF: TextInputPrefs = { period: false, quotes: false, dashes: false, quoteChars: ['“', '”', '‘', '’'] }
