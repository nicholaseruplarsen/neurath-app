export const AGENT_OWNERS: Record<string, string | null> = {
  Scholar: null,
  Builder: null,
  Seer: 'Scholar',
  Lab: 'Scholar',
  Analyst: 'Venture',
  Steward: 'Venture',
  Keeper: 'Venture',
  Ive: 'Venture',
  Speed: 'Builder',
  Lean: 'Builder'
}

export function fixedOwner(name: string | null | undefined): string | null | undefined {
  return name && Object.hasOwn(AGENT_OWNERS, name) ? AGENT_OWNERS[name] : undefined
}
