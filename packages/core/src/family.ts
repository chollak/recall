/** How a relation word places a person: kind of tie and generation offset (+1 = younger). */
export interface RelationInfo {
  /** Russian word shown in the app. */
  label: string;
  group: "family" | "friends" | "work" | "other";
  /** Generations below the person the relation is about: parent −1, child +1. Null: not family. */
  generation: number | null;
}

/** Apple's built-in labels, in English, to Russian words. */
const APPLE: Record<string, string> = {
  mother: "мама",
  father: "папа",
  parent: "родитель",
  brother: "брат",
  sister: "сестра",
  child: "ребёнок",
  son: "сын",
  daughter: "дочь",
  spouse: "супруг(а)",
  husband: "муж",
  wife: "жена",
  partner: "партнёр",
  friend: "друг",
  assistant: "ассистент",
  manager: "руководитель",
  grandmother: "бабушка",
  grandfather: "дедушка",
  grandparent: "бабушка или дедушка",
  grandson: "внук",
  granddaughter: "внучка",
  grandchild: "внук",
  aunt: "тётя",
  uncle: "дядя",
  niece: "племянница",
  nephew: "племянник",
  cousin: "двоюродный брат или сестра",
  "mother-in-law": "тёща или свекровь",
  "father-in-law": "тесть или свёкор",
  "son-in-law": "зять",
  "daughter-in-law": "невестка",
  "brother-in-law": "шурин или деверь",
  "sister-in-law": "золовка или свояченица",
  colleague: "коллега",
  boss: "начальник",
};

/** Word stems → group and generation. First match wins, so longer stems go first. */
const RULES: [RegExp, RelationInfo["group"], number | null][] = [
  [/прабаб|прадед/, "family", -3],
  [/двоюродн/, "family", 0],
  [/правнук/, "family", 3],
  [/бабушк|дедушк|^дед|^баб/, "family", -2],
  [/внук|внучк/, "family", 2],
  [/тёщ|тещ|свекров|тест|свёкор|свекор/, "family", -1],
  [/зят|невестк|сноха/, "family", 1],
  [/шурин|девер|золовк|свояч|свояк/, "family", 0],
  [/мам|мать|пап|отец|отч|родител/, "family", -1],
  [/дяд|тёт|тет/, "family", -1],
  [/племянн/, "family", 1],
  [/сын|доч|ребён|ребен|дет/, "family", 1],
  [/брат|сестр/, "family", 0],
  [/муж|жена|супруг|партнёр|партнер/, "family", 0],
  [/родств|родн|семь/, "family", null],
  [/друг|подруг|приятел|товарищ/, "friends", null],
  [/коллег|начальн|руковод|ассистент|сотрудн|партнёр по|клиент|работ/, "work", null],
];

/** Understands a relation word in Russian or an Apple label in English. */
export function relationInfo(raw: string): RelationInfo {
  const text = raw.trim().toLowerCase();
  const label = APPLE[text] ?? raw.trim();
  const lower = label.toLowerCase();
  for (const [re, group, generation] of RULES) {
    if (re.test(lower)) return { label, group, generation };
  }
  return { label, group: "other", generation: null };
}
