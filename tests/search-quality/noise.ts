// ============================================================================
// Vault — Question Set: Noise
// Unrelated memories, so that the right one has to be found among thousands.
// They are made of everyday technical words, also the ones the questions use,
// but no sentence means anything. The same numbers give the same texts.
// ============================================================================

const words = (text: string) => text.trim().split(/\s+/);

const THINGS = words(`
  account address adapter admin agent alert animation archive array avatar badge banner basket batch branch browser
  bucket buffer build bundle button cache calendar callback camera card catalog category certificate channel chart
  checkbox checkout client clock cluster column command comment commit component config connection console container
  cookie cookies copy counter country coupon currency cursor customer dashboard database decorator default delay delivery
  dependency device dialog diff digest directory discount disk document domain download draft driver editor email encoder
  endpoint entry environment error event export extension factory feature feed field file filter flag folder font footer
  form format formatter frame function gallery gateway graph grid group guide handler hash header heading helper history
  hook host icon image import index input installer interface invoice item iterator job key keyboard label language layer
  layout library license limit link list listener loader locale lock log loop machine mail map marker memory menu merge
  message metadata method middleware migration mirror mock model module monitor name network node note notification number
  object office offset option order output package page panel parser partner password patch path payment permission photo
  picker pipeline plan player plugin policy pool popup port prefix preset preview price printer process product profile
  project prompt property protocol provider proxy query queue range rate reader record redirect reference region registry
  release renderer report repository request resolver response result review role route router row rule runner runtime
  sample schedule schema scope screen script search section secret selector sensor server service session setting shape
  shell shipment shortcut sidebar signal slider slot snapshot socket sort source stage state status step stock storage
  stream string style subscription summary support switch symbol table tag target task team template terminal test text
  theme thread thumbnail ticket timeline timeout timer title toggle token tool toolbar tooltip total trace tracker traffic
  transaction translation tree trigger tutorial type upload user utility validator value variable vendor version video
  view visitor warehouse warning webhook widget window wizard worker workflow workspace wrapper zone
`);
const ACTIONS = words(`
  accepts adds allows applies approves archives assigns attaches blocks builds caches calls cancels changes charges checks
  clears closes collects compares compiles connects converts copies counts creates debounces decides defines deletes
  deploys detects displays drops emits encodes ends exports extends fetches filters finds flushes formats freezes groups
  handles hides holds ignores imports installs joins keeps launches limits links loads locks logs matches measures merges
  migrates mounts moves normalizes notifies opens orders parses pauses pins plans prints protects publishes pushes queues
  reads rebuilds receives records redirects refreshes registers rejects reloads removes renames renders repairs replaces
  reports requests reserves resets resizes resolves restarts restores retries returns reviews rotates rounds runs samples
  saves scales schedules searches selects sends shares shows signs skips sorts splits starts stops stores streams submits
  supports syncs tests throttles tracks translates trims updates uploads validates verifies waits warns watches wraps writes
`);
const QUALITIES = words(`
  active additional alternative anonymous asynchronous automatic available basic big binary blank bright broken cached
  central certain clean client-side complete compressed configured connected convenient critical current custom daily dark
  default detailed different digital direct double duplicate dynamic early empty encrypted exact exclusive existing expired
  explicit external extra failed fast final first fixed flexible free full generic global hidden high identical idle
  incremental independent initial inline internal invalid large last late lazy legacy light local long low main manual
  maximum minimum minor missing mobile modern monthly multiple mutable narrow native nested new normal obsolete offline old
  open optional outgoing parallel partial peak pending permanent persistent plain popular portable primary private public
  quick random rare raw readable recent recursive redundant regular relative remote reusable safe secondary secure
  separate serverless shared short signed silent similar simple single slow small sorted special stable stale static
  strict successful synchronous temporary tiny top typed unique unknown unsafe unused urgent valid visible weekly wide
`);
const TIMES = words('before after while until unless because whenever once');
const TYPES = ['decision', 'summary', 'session', 'reference', 'plan', 'artifact', 'handoff'];

export interface NoiseMemory {
  memoryType: string;
  title: string;
  subject: string;
  summary: string;
  content: string | null;
  keywords: string[];
  promoted: boolean;
  daysAgo: number;
}

/** `isLong` adds a full text of up to twelve paragraphs to most of them. */
export function* makeNoise(count: number, { isLong = false, seed = 7 } = {}): Generator<NoiseMemory> {
  let state = seed;
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
  const pick = (from: string[]) => from[Math.floor(random() * from.length)]!;
  const thing = () => (random() < 0.4 ? `${pick(QUALITIES)} ${pick(THINGS)}` : pick(THINGS));
  const sentence = () => `The ${thing()} ${pick(ACTIONS)} the ${thing()} ${pick(TIMES)} the ${thing()} ${pick(ACTIONS)} a ${thing()}.`;
  const paragraph = () => Array.from({ length: 2 + Math.floor(random() * 3) }, sentence).join(' ');

  for (let index = 0; index < count; index += 1) {
    yield {
      memoryType: pick(TYPES),
      title: `The ${thing()} ${pick(ACTIONS)} the ${thing()}`,
      subject: `${pick(THINGS)} ${pick(THINGS)}`,
      summary: paragraph(),
      content: isLong ? Array.from({ length: Math.floor(random() * 13) }, paragraph).join('\n\n') || null : null,
      keywords: Array.from({ length: 5 }, () => pick(THINGS)),
      promoted: random() < 0.1,
      daysAgo: random() * 365,
    };
  }
}
