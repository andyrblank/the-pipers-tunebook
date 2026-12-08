// Sound-pack registry and tuning/loop metadata for the public tune player.
// Offers only CC0 recorded chanter samples and Web Audio synthesis; URLs stay relative for subpath hosting.

export type NoteName = 'LG' | 'LA' | 'B' | 'C' | 'D' | 'E' | 'F' | 'HG' | 'HA';

export interface SampleSpec {
  file: string;
  url?: string;
  nativeHz: number;
  loopStart: number;
  loopEnd: number;
  startOffset: number;
  gain: number;
}

export interface SoundPackDescriptor {
  id: string;
  label: string;
  kind: 'samples' | 'synth';
  creditHtml: string;
  chanter?: Record<NoteName, SampleSpec>;
  drones?: SampleSpec[];
}

export interface ServerSoundPack {
  id: string;
  label?: string;
  kind?: 'samples' | 'synth';
  creditHtml?: string;
  files?: Record<string, string>;
}

export const DEFAULT_SOUND_PACK_ID = 'cc0-chanter';

const kcbGhbChanterSpec: SampleSpec = {
  file: 'audio/packs/kcb-ghb/Chanter.flac',
  nativeHz: 482.303,
  loopStart: 0.399062,
  loopEnd: 0.853875,
  startOffset: 0,
  gain: 1,
};

const kcbSmallpipesChanterSpec: SampleSpec = {
  file: 'audio/packs/kcb-smallpipes/Chanter.flac',
  nativeHz: 441.085,
  loopStart: 0.459875,
  loopEnd: 0.808875,
  startOffset: 0,
  gain: 1,
};

function repeatForNotes(spec: SampleSpec): Record<NoteName, SampleSpec> {
  return {
    LG: { ...spec },
    LA: { ...spec },
    B: { ...spec },
    C: { ...spec },
    D: { ...spec },
    E: { ...spec },
    F: { ...spec },
    HG: { ...spec },
    HA: { ...spec },
  };
}

export const SOUND_PACK_METADATA: Record<string, SoundPackDescriptor> = {
  'cc0-chanter': {
    id: 'cc0-chanter',
    label: 'Recorded chanter (CC0)',
    kind: 'samples',
    creditHtml: 'The chanter uses recorded bagpipe notes; the drones are synthesized. Samples by <a href="https://freesound.org/people/IowaSpaceWizard/packs/29644/" target="_blank" rel="noopener noreferrer">IowaSpaceWizard (CC0)</a>.',
    chanter: {
      LG: { file: 'audio/packs/cc0-chanter/Low-G.flac', nativeHz: 428.935, loopStart: 0.250317, loopEnd: 0.94619, startOffset: 0, gain: 1 },
      LA: { file: 'audio/packs/cc0-chanter/Low-A.flac', nativeHz: 489.489, loopStart: 0.250204, loopEnd: 0.947778, startOffset: 0, gain: 1 },
      B: { file: 'audio/packs/cc0-chanter/B.flac', nativeHz: 549.078, loopStart: 0.250295, loopEnd: 0.953878, startOffset: 0, gain: 1 },
      C: { file: 'audio/packs/cc0-chanter/C.flac', nativeHz: 612.444, loopStart: 0.250159, loopEnd: 0.95127, startOffset: 0, gain: 1 },
      D: { file: 'audio/packs/cc0-chanter/D.flac', nativeHz: 657.731, loopStart: 0.250045, loopEnd: 0.949955, startOffset: 0, gain: 1 },
      E: { file: 'audio/packs/cc0-chanter/E.flac', nativeHz: 737.841, loopStart: 0.250249, loopEnd: 0.948367, startOffset: 0, gain: 1 },
      F: { file: 'audio/packs/cc0-chanter/F.flac', nativeHz: 813.862, loopStart: 0.250136, loopEnd: 0.947528, startOffset: 0, gain: 1 },
      HG: { file: 'audio/packs/cc0-chanter/High-G.flac', nativeHz: 878.845, loopStart: 0.250136, loopEnd: 0.948549, startOffset: 0, gain: 1 },
      HA: { file: 'audio/packs/cc0-chanter/High-A.flac', nativeHz: 984.195, loopStart: 0.250136, loopEnd: 0.948322, startOffset: 0, gain: 1 },
    },
  },
  'kcb-ghb': {
    id: 'kcb-ghb',
    label: 'Highland bagpipe (KCB)',
    kind: 'samples',
    creditHtml: 'Highland bagpipe samples by Kent Brodie (<a href="https://celticnationspipeband.com/BMWSOUND/" target="_blank" rel="noopener noreferrer">Celtic Nations Pipe Band</a>, <a href="mailto:kent.brodie@gmail.com">kent.brodie@gmail.com</a>), used with permission.',
    chanter: repeatForNotes(kcbGhbChanterSpec),
    drones: [
      {
        file: 'audio/packs/kcb-ghb/Drones.flac',
        nativeHz: 479.053,
        loopStart: 0.220375,
        loopEnd: 0.453937,
        startOffset: 0,
        gain: 0.7,
      },
    ],
  },
  'kcb-smallpipes': {
    id: 'kcb-smallpipes',
    label: 'Smallpipes (Walsh)',
    kind: 'samples',
    creditHtml: 'Walsh Smallpipes samples by Kent Brodie (<a href="https://celticnationspipeband.com/BMWSOUND/" target="_blank" rel="noopener noreferrer">Celtic Nations Pipe Band</a>, <a href="mailto:kent.brodie@gmail.com">kent.brodie@gmail.com</a>), used with permission.',
    chanter: repeatForNotes(kcbSmallpipesChanterSpec),
    drones: [
      {
        file: 'audio/packs/kcb-smallpipes/Drones.flac',
        nativeHz: 441.442,
        loopStart: 0.704688,
        loopEnd: 1.795125,
        startOffset: 0,
        gain: 0.7,
      },
    ],
  },
  synth: {
    id: 'synth',
    label: 'Synthesized (original)',
    kind: 'synth',
    creditHtml: 'Synthesized chanter and drones (Web Audio).',
  },
};

function withResolvedUrls(
  base: SoundPackDescriptor,
  server: ServerSoundPack | undefined,
  resolveUrl: (path: string) => string,
): SoundPackDescriptor {
  const files = server?.files ?? {};
  const chanter = base.chanter
    ? Object.fromEntries(
      Object.entries(base.chanter).map(([note, spec]) => [
        note,
        { ...spec, url: resolveUrl(files[spec.file] || spec.file) },
      ]),
    ) as Record<NoteName, SampleSpec>
    : undefined;
  const drones = base.drones?.map((spec) => ({
    ...spec,
    url: resolveUrl(files[spec.file] || spec.file),
  }));
  return {
    id: base.id,
    label: server?.label || base.label,
    kind: server?.kind || base.kind,
    creditHtml: server?.creditHtml || base.creditHtml,
    chanter,
    drones,
  };
}

/** Builds the ordered list of SoundPackDescriptors from server config, keeping relative URLs when needed for subpath hosting. */
export function resolveSoundPacks(
  serverPacks?: readonly ServerSoundPack[] | string | null,
  resolveUrl: (path: string) => string = (path) => path,
): SoundPackDescriptor[] {
  let parsed: readonly ServerSoundPack[] | null = null;
  if (typeof serverPacks === 'string' && serverPacks) {
    try {
      const candidate = JSON.parse(serverPacks);
      if (Array.isArray(candidate)) parsed = candidate as ServerSoundPack[];
    } catch { /* fall through */ }
  } else if (Array.isArray(serverPacks)) {
    parsed = serverPacks;
  }

  if (parsed && parsed.length > 0) {
    const out: SoundPackDescriptor[] = [];
    for (const item of parsed) {
      const base = SOUND_PACK_METADATA[item.id];
      if (base) out.push(withResolvedUrls(base, item, resolveUrl));
    }
    if (out.length > 0) return out;
  }

  return Object.values(SOUND_PACK_METADATA).map((pack) => withResolvedUrls(pack, undefined, resolveUrl));
}
