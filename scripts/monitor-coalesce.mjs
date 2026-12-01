#!/usr/bin/env node

import { createInterface } from 'node:readline'

const quiet = (Number(process.argv[2]) || 15) * 1000
const max = (Number(process.argv[3]) || 120) * 1000
let buf = []
let first = 0
let timer = null

function flush() {
  if (timer) clearTimeout(timer)
  timer = null
  if (!buf.length) return
  process.stdout.write(`${buf.join('\n')}\n`)
  buf = []
  first = 0
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
rl.on('line', (line) => {
  buf.push(line)
  if (!first) first = Date.now()
  if (timer) clearTimeout(timer)
  const wait = Math.min(quiet, first + max - Date.now())
  if (wait <= 0) flush()
  else timer = setTimeout(flush, wait)
})
rl.on('close', flush)
process.stdout.on('error', () => process.exit(0))
