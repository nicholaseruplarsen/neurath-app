export type TexBuildStep = 'cached' | 'join' | 'build'

export function texBuildStep(cachedDisk: string | undefined, inflightDisk: string | undefined, disk: string): TexBuildStep {
  if (cachedDisk === disk) return 'cached'
  if (inflightDisk === disk) return 'join'
  return 'build'
}
