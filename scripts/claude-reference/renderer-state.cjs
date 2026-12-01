// Hooks only the locally served compiled modules. Original vendor files stay intact.
function instrumentRendererModule(source){
 let result=source
 if(source.includes('dframe-store')){
  const blocks=[...source.matchAll(/export\s*\{([^}]+)\}\s*(?:;|$)/g)],block=blocks.at(-1)
  const names=block?[...new Set(block[1].split(',').map(item=>item.trim().split(/\s+as\s+/)[0]).filter(name=>/^[A-Za-z_$][\w$]*$/.test(name)))]:[]
  if(names.length)result+='\n;for(const candidate of ['+names.join(',')+']){if(typeof candidate?.getState!=="function")continue;const state=candidate.getState();if(Array.isArray(state?.pinnedOrder)&&state.groupByByMode&&state.sortByByMode){globalThis.__CLAUDE_REFERENCE_DFRAME_STORE__=candidate;break}}\n'
 }
 // The provider's QueryClient is private and minified identifiers change per
 // build. Its first structural-sharing default identifies the existing client.
 // Keep this an expression: these calls occur inside a comma-chain return.
 const defaults=[...source.matchAll(/([A-Za-z_$][\w$]*)\.setQueryDefaults\(\[[^\]]+\],\{structuralSharing:/g)]
 if(defaults.length===1){
  const anchor=defaults[0][0],client=defaults[0][1]
  result=result.replace(anchor,'(globalThis.__CLAUDE_REFERENCE_QUERY_CLIENT__='+client+','+client+').setQueryDefaults'+anchor.slice(anchor.indexOf('(')))
 }
 return result
}
module.exports={instrumentRendererModule}
