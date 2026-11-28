export const INCLUDES = ['a_samp.inc', 'core.inc', 'float.inc', 'string.inc', 'open.mp.inc', 'zcmd.inc', 'izcmd.inc', 'sscanf2.inc'];

export async function loadIncludes(base) {
  const files = await Promise.all(INCLUDES.map(async (name) => [name, await (await fetch(new URL('include/' + name, base))).text()]));
  return Object.fromEntries(files);
}
