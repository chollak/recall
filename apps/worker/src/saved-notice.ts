const PARA_LABEL: Record<string, string> = {
  inbox: "Входящие",
  project: "Проекты",
  area: "Сферы",
  resource: "Ресурсы",
  archive: "Архив",
};

export interface SavedNoticeInput {
  title: string;
  tags: string[];
  para?: string | null | undefined;
  people?: string[] | undefined;
}

/** The text that replaces the bot's "saved" reply once AI has processed the record. */
export function savedNotice({ title, tags, para, people = [] }: SavedNoticeInput): string {
  const lines = [`✅ Сохранено: ${title}`];
  if (tags.length > 0) lines.push(tags.map((t) => `#${t.replace(/\s+/g, "_")}`).join(" "));
  const folder = para ? PARA_LABEL[para] : undefined;
  if (folder) lines.push(`Папка: ${folder}`);
  if (people.length > 0) lines.push(`Люди: ${people.join(", ")}`);
  return lines.join("\n");
}
