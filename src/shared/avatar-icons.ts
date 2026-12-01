import { PEOPLE } from './inbox'

const FACES = [
  'BTNJaina', 'BTNThrall', 'BTNHeroMountainKing', 'BTNHeroPaladin', 'BTNHeroBlademaster', 'BTNHeroFarseer', 'BTNHeroTaurenChieftain',
  'BTNHeroLich', 'BTNFurion', 'BTNHeroDreadLord', 'BTNHeroDeathKnight', 'BTNHeroCryptLord', 'BTNHeroDemonHunter', 'BTNKeeperOfTheGrove',
  'BTNHeroMoonPriestess', 'BTNHeroWarden', 'BTNHeroBloodElfPrince', 'BTNShadowHunter', 'BTNPandarenBrewmaster', 'BTNBeastMaster',
  'BTNHeroRanger', 'BTNRexxar', 'BTNKelThuzad', 'BTNAkama', 'BTNTichondrius', 'BTNArchimonde', 'BTNKiljaedin', 'BTNGuldan',
  'BTNHellScream', 'BTNProudMoore', 'BTNShandris', 'BTNGarithos', 'BTNSorceress', 'BTNPriest', 'BTNFootman', 'BTNKnight', 'BTNRifleman',
  'BTNSpellBreaker', 'BTNGrunt', 'BTNHeadhunter', 'BTNShaman', 'BTNWitchDoctor', 'BTNTauren', 'BTNNecromancer', 'BTNBanshee', 'BTNArcher',
  'BTNHuntress', 'BTNDryad', 'BTNDruidOfTheClaw', 'BTNDruidOfTheTalon', 'BTNNagaSeaWitch', 'BTNOgreMagi', 'BTNSatyr',
  'BTNChaosBlademaster', 'BTNChaosGrom', 'BTNDranaiAkama', 'BTNPriestessOfTheMoon', 'BTNBloodMage2', 'BTNEvilIllidan',
  'BTNGhostOfKelThuzad', 'BTNHeroArchDruid', 'BTNDarkTrollShadowPriest', 'BTNForestTrollShadowPriest', 'BTNIceTrollShaman', 'BTNOgreLord',
  'BTNOgre', 'BTNGnollKing', 'BTNKobold', 'BTNBandit', 'BTNBanditLord', 'BTNBanditMage', 'BTNAssassin', 'BTNPriestAdept',
  'BTNSorceressMaster', 'BTNNagaMyrmidon', 'BTNNagaSummoner', 'BTNSeaWitch', 'BTNSatyrTrickster', 'BTNFurbolg', 'BTNTheCaptain', 'BTNSpy',
  'BTNHighElvenArcher', 'BTNPitLord', 'BTNDoomGuard', 'BTNFelGuard', 'BTNDemoness', 'BTNOrcWarlock', 'BTNChaosWarlock', 'BTNChaosWarlord',
  'BTNSpiritWalker', 'BTNDranaiMage', 'BTNSkeletalOrcChampion', 'BTNSkeletonMage', 'BTNGhostMage', 'BTNNecromancerMaster',
  'BTNBansheeMaster', 'BTNWitchDoctorMaster', 'BTNShamanMaster'
]

const WORKERS = [
  'BTNPeon', 'BTNPeasant', 'BTNAcolyte', 'BTNChaosPeon', 'BTNBloodElfPeasant', 'BTNMurgalSlave', 'BTNVillagerMan', 'BTNVillagerWoman',
  'BTNElfVillager', 'BTNFemaleElfVillager', 'BTNGoblinSapper', 'BTNMilitia', 'BTNVillagerMan1'
]
const CHORES = ['Martin', 'Kent', 'Don', 'Sanjay', 'Ken']

const OWN: Record<string, string> = { Jarvis: 'BTNArthas', Venture: 'BTNSylvanusVenture', Harness: 'BTNHeroArchMage', Compute: 'BTNHeroTinker', Analyst: 'BTNHeroAlchemist', 'venture-research': 'BTNHeroAlchemist', 'venture-data': 'BTNSteward', Speed: 'BTNHeroBlademaster', Theorist: 'BTNHeroFarseer', Lean: 'BTNChaosBlademaster', Sentinel: 'BTNHeroWarden' }
const OWNED_AFTER_PEOPLE_KEEP_THEIRS = new Set(['BTNChaosBlademaster', 'BTNHeroWarden'])

const ASSIGNED: Record<string, string> = (() => {
  const out: Record<string, string> = { ...OWN }
  CHORES.forEach((n, i) => (out[n] = WORKERS[i]))
  const taken = new Set(Object.values(out))
  const faces = FACES.filter((f) => !taken.has(f) || OWNED_AFTER_PEOPLE_KEEP_THEIRS.has(f))
  for (const f of OWNED_AFTER_PEOPLE_KEEP_THEIRS) {
    const at = faces.indexOf(f)
    if (at < 0) continue
    const spare = faces.pop()!
    if (at < faces.length) faces[at] = spare
  }
  PEOPLE.filter((p) => !(p.name in out)).forEach((p, i) => (out[p.name] = faces[i % faces.length]))
  return out
})()
const SPARE_WORKERS = WORKERS.slice(CHORES.length)

const hash = (s: string) => [...s].reduce((h, c) => (h * 33 + c.charCodeAt(0)) >>> 0, 5381)

export function agentIcon(icons: string[], picks: Record<string, string>, name: string): string | null {
  if (!icons.length) return null
  const icon = (name === 'Jarvis' ? null : picks[name]) ?? ASSIGNED[name] ?? SPARE_WORKERS[hash(name) % SPARE_WORKERS.length]
  return icons.includes(icon) ? icon : null
}
