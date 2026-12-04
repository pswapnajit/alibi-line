// Seeded case generator. Every call gets a fresh, solvable case.
//
// Shape of every case (the deduction is always fair and always the same size):
// - Something was stolen from the crime room between 9:30 and 9:50.
// - The CULPRIT claims to have spent the evening in room L.
// - The WITNESS really was in room L, alone, from 9:30. At 9:35 a fuse blew and
//   room L went dark for ten minutes. The culprit was never there, so the culprit
//   does not know about the blackout.
// - The THIRD suspect saw the witness walk into room L at about 9:30.
// Each innocent also hides a harmless secret, so everyone sounds a little guilty.
// The facts live here, on the server. Each character's prompt gets only what that
// character would know (see prompt.ts), so the culprit cannot leak what it never saw.

export type Gender = "f" | "m";
export type SuspectRole = "culprit" | "witness" | "third";

export interface Suspect {
  id: string; // short key used in control tags, e.g. "mira"
  name: string; // "Mira Castell"
  first: string; // "Mira"
  gender: Gender;
  job: string; // "the night porter"
  personality: string;
  speech: string; // how they talk
  locale: string; // TTS language code that carries this suspect's voice
  voice: string; // Google Chirp 3 HD voice name
  role: SuspectRole;
  digit: string; // DTMF key that calls this suspect in
}

export interface Case {
  seed: number;
  number: string; // spoken case number, e.g. "4 1 7"
  setting: Setting;
  object: string;
  crimeRoom: string;
  claimedRoom: string; // room L
  thirdRoom: string;
  hidingPlace: string;
  motive: string;
  secrets: Record<string, string>; // innocent suspect id -> harmless secret
  suspects: Suspect[]; // in briefing order
  sergeant: { name: string; voice: string; locale: string };
}

interface Setting {
  key: string;
  name: string; // "the Halvorsen Lodge"
  blurb: string; // one line, read by the sergeant
  object: string;
  crimeRoom: string;
  rooms: string[]; // candidate alibi rooms (never the crime room)
  hiding: string[];
}

export const SETTINGS: Setting[] = [
  {
    key: "lodge",
    name: "the Halvorsen Lodge",
    blurb: "a mountain hotel snowed in for the night",
    object: "the Halvorsen sapphire",
    crimeRoom: "the trophy lounge",
    rooms: ["the library", "the wine cellar", "the ski room", "the sauna", "the games room"],
    hiding: ["inside a ski boot in the drying room", "in the ashes bucket by the big fireplace", "taped under a billiard table"],
  },
  {
    key: "train",
    name: "the Silver Meridian sleeper train",
    blurb: "an overnight train crawling through a storm",
    object: "an ambassador's sealed dispatch case",
    crimeRoom: "compartment eleven",
    rooms: ["the dining car", "the observation car", "the luggage van", "the bar car", "the guard's van"],
    hiding: ["in the water tank above the washroom", "behind a loose panel in the corridor", "rolled inside a spare blanket"],
  },
  {
    key: "club",
    name: "the Marigold jazz club",
    blurb: "a basement club on a rainy Saturday night",
    object: "the bandleader's gold-plated trumpet",
    crimeRoom: "the green room",
    rooms: ["the coat check", "the kitchen", "the rooftop", "the record store room", "the piano lounge"],
    hiding: ["in the bass drum case", "under the ice in the bar cooler", "inside a coat in the lost property box"],
  },
  {
    key: "museum",
    name: "the Kestrel natural history museum",
    blurb: "a museum hosting a late-night fundraising gala",
    object: "a fossilised dinosaur egg",
    crimeRoom: "the fossil gallery",
    rooms: ["the map room", "the gift shop", "the whale hall", "the members' lounge", "the roof garden"],
    hiding: ["inside a stuffed penguin in the stores", "in a gift-shop box of plush toys", "in a crate on the loading dock"],
  },
  {
    key: "lighthouse",
    name: "the Gull Island lighthouse",
    blurb: "a lighthouse fundraiser cut off by the evening tide",
    object: "the keeper's antique brass compass",
    crimeRoom: "the lamp room",
    rooms: ["the boathouse", "the keeper's kitchen", "the radio shed", "the guest cottage", "the chapel"],
    hiding: ["in a lobster pot under the jetty", "inside the foghorn housing", "in a tin of ship's biscuits"],
  },
  {
    key: "studio",
    name: "Starlight Film Studios",
    blurb: "a film studio throwing a wrap party for its monsoon musical",
    object: "the leading lady's emerald necklace",
    crimeRoom: "the costume store",
    rooms: ["the editing suite", "sound stage two", "the canteen", "the make-up room", "the props workshop"],
    hiding: ["inside the rain machine", "in a box of fake jewellery on the props shelf", "under the floor of the dance set"],
  },
];

const JOBS: Array<{ job: string; personality: string; speech: string }> = [
  { job: "the night porter", personality: "anxious, eager to please, terrified of losing the job", speech: "rushed, apologetic, says 'sorry' a lot" },
  { job: "the head chef", personality: "proud, short-tempered, hates being kept from the kitchen", speech: "blunt, clipped sentences, a little theatrical" },
  { job: "the visiting professor", personality: "pompous, condescending, loves the sound of their own voice", speech: "long words, corrects the detective's grammar" },
  { job: "the photographer", personality: "charming, flirtatious, always angling for a story", speech: "breezy, jokey, calls the detective 'darling'" },
  { job: "the security guard", personality: "gruff, by-the-book, defensive about the patrol schedule", speech: "short, formal, says 'negative' and 'affirmative'" },
  { job: "the owner's heir", personality: "spoiled, bored, quietly broke", speech: "drawling, sarcastic, sighs a lot" },
  { job: "the bookkeeper", personality: "precise, nervous, obsessed with times and numbers", speech: "exact times to the minute, fussy" },
  { job: "the retired colonel", personality: "blustering, old-fashioned, hard of hearing when convenient", speech: "booming, says 'what?' and 'in my day'" },
  { job: "the singer", personality: "dramatic, vain, treats every question as an insult or a compliment", speech: "big emotional swings, hums between thoughts" },
  { job: "the mechanic", personality: "laconic, practical, distrusts posh people", speech: "few words, dry humour" },
];

const NAMES: Record<Gender, Array<[string, string]>> = {
  f: [["Mira", "Castell"], ["Ada", "Quill"], ["Rosalind", "Pike"], ["Nadia", "Brandt"], ["Imogen", "Hale"], ["Priya", "Raman"], ["Ines", "Vidal"], ["Margot", "Lane"]],
  m: [["Felix", "Marlow"], ["Victor", "Crane"], ["Tomas", "Reyes"], ["Arthur", "Bell"], ["Rohan", "Mehta"], ["Oskar", "Lind"], ["Desmond", "Fry"], ["Jasper", "Wolfe"]],
};

// Only the Chirp 3 HD voices Twilio supports in every locale used below (en-US, en-GB, en-AU, en-IN).
// Others (Despina, Callirrhoe, Iapetus, Algenib…) are accepted by ConversationRelay but play as silence.
const VOICES: Record<Gender, string[]> = {
  f: ["Kore", "Aoede", "Leda", "Zephyr"],
  m: ["Charon", "Fenrir", "Orus", "Puck"],
};

const SUSPECT_LOCALES = ["en-GB", "en-AU", "en-IN"];

const SECRETS = [
  "you were sneaking a cigarette after promising everyone you had quit",
  "you were secretly phoning a bookmaker about a bet you cannot afford to lose",
  "you were reading someone else's private letters out of pure nosiness",
  "you were meeting someone for a secret romance and swore to keep it quiet",
  "you had quietly helped yourself to a very expensive bottle of wine",
  "you were rehearsing an audition piece and would die of embarrassment if anyone knew",
  "you were writing a resignation letter you have not handed in yet",
  "you broke a vase earlier in the evening and hid the pieces",
];

const MOTIVES = [
  "you owe a dangerous man a lot of money and he wants it by Monday",
  "you were passed over and humiliated, and you wanted to take something back",
  "a private collector offered you a fortune, no questions asked",
  "you believe it rightfully belonged to your family and was stolen from them long ago",
];

const SERGEANTS = [
  { name: "Sergeant Doyle", voice: "Charon" },
  { name: "Sergeant Okafor", voice: "Kore" },
  { name: "Sergeant Brennan", voice: "Fenrir" },
  { name: "Sergeant Alvarez", voice: "Aoede" },
];

// mulberry32: small, fast, good enough for shuffling game content.
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(r: () => number, list: readonly T[]): T {
  return list[Math.floor(r() * list.length)];
}

function shuffle<T>(r: () => number, list: readonly T[]): T[] {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// Stable 32-bit hash for turning a Call SID into a seed.
export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function generateCase(seed: number): Case {
  const r = rng(seed);
  const setting = pick(r, SETTINGS);
  const rooms = shuffle(r, setting.rooms);
  const jobs = shuffle(r, JOBS).slice(0, 3);
  const genders: Gender[] = shuffle(r, ["f", "m", r() < 0.5 ? "f" : "m"] as Gender[]);
  const roles: SuspectRole[] = shuffle(r, ["culprit", "witness", "third"] as SuspectRole[]);
  const locales = shuffle(r, SUSPECT_LOCALES);
  const usedNames = new Set<string>();
  const usedVoices = new Set<string>();
  const sergeant = pick(r, SERGEANTS);
  usedVoices.add(sergeant.voice);

  const suspects: Suspect[] = jobs.map((j, i) => {
    const g = genders[i];
    let first: string, last: string;
    do {
      [first, last] = pick(r, NAMES[g]);
    } while (usedNames.has(first));
    usedNames.add(first);
    let voice: string;
    do {
      voice = pick(r, VOICES[g]);
    } while (usedVoices.has(voice));
    usedVoices.add(voice);
    return {
      id: first.toLowerCase(),
      name: `${first} ${last}`,
      first,
      gender: g,
      job: j.job,
      personality: j.personality,
      speech: j.speech,
      locale: locales[i],
      voice,
      role: roles[i],
      digit: String(i + 1),
    };
  });

  const secretPool = shuffle(r, SECRETS);
  const secrets: Record<string, string> = {};
  for (const s of suspects) if (s.role !== "culprit") secrets[s.id] = secretPool.pop()!;

  return {
    seed,
    number: String(100 + (seed % 900)).split("").join(" "),
    setting,
    object: setting.object,
    crimeRoom: setting.crimeRoom,
    claimedRoom: rooms[0],
    thirdRoom: rooms[1],
    hidingPlace: pick(r, setting.hiding),
    motive: pick(r, MOTIVES),
    secrets,
    suspects,
    sergeant: { name: sergeant.name, voice: sergeant.voice, locale: "en-US" },
  };
}

export function byRole(c: Case, role: SuspectRole): Suspect {
  return c.suspects.find((s) => s.role === role)!;
}

export function voiceName(locale: string, voice: string): string {
  return `${locale}-Chirp3-HD-${voice}`;
}

// Names and jobs, joined for speech: "Mira Castell, the night porter; ..."
export function roster(c: Case): string {
  const parts = c.suspects.map((s) => `${s.name}, ${s.job}`);
  return `${parts[0]}; ${parts[1]}; and ${parts[2]}`;
}

// Words the speech recognizer should expect on this call.
export function hints(c: Case): string {
  const words = new Set<string>();
  for (const s of c.suspects) {
    words.add(s.first);
    words.add(s.name.split(" ")[1]);
  }
  words.add("sergeant");
  words.add("accuse");
  words.add("alibi");
  return [...words].join(",");
}

// Fixed, server-written text for the end of the case. The model never decides
// who did it; it only plays the scene once the server has.
export function solutionText(c: Case): string {
  const culprit = byRole(c, "culprit");
  const witness = byRole(c, "witness");
  const third = byRole(c, "third");
  return (
    `${culprit.first} swore they spent the evening in ${c.claimedRoom}. ` +
    `But ${witness.first} was in ${c.claimedRoom}, alone, from half past nine, and ${third.first} saw ${witness.first} go in. ` +
    `And at nine thirty-five a fuse blew and ${c.claimedRoom} went dark for ten minutes. Anyone really in there would remember that. ${culprit.first} didn't. ` +
    `${c.object} was found ${c.hidingPlace}.`
  );
}
