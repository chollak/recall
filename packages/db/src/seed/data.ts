/** Demo content for local development. Every row is tagged DEMO_TAG so `--reset` can remove it. */
export const DEMO_TAG = "демо";

type Kind = "idea" | "task" | "note" | "reminder" | "contact";
type Para = "inbox" | "project" | "area" | "resource" | "archive";

export interface DemoItem {
  key: string;
  type: "link" | "note" | "voice" | "telegram_post";
  kind?: Kind;
  para: Para;
  sourceUrl?: string;
  rawText?: string;
  title: string;
  summary: string;
  tags: string[];
  daysAgo: number;
  people?: string[];
  remindInDays?: number;
}

export const DEMO_ITEMS: DemoItem[] = [
  {
    key: "para",
    type: "link",
    para: "resource",
    sourceUrl: "https://fortelabs.com/blog/para/",
    title: "Метод PARA: проекты, сферы, ресурсы, архив",
    summary:
      "Тьяго Форте предлагает раскладывать всю информацию по четырём папкам по степени действенности: проекты с дедлайном, сферы ответственности, ресурсы по темам и архив.",
    tags: ["pkm", "продуктивность"],
    daysAgo: 21,
  },
  {
    key: "progressive",
    type: "link",
    para: "resource",
    sourceUrl:
      "https://fortelabs.com/blog/progressive-summarization-a-practical-technique-for-designing-discoverable-notes/",
    title: "Прогрессивное конспектирование",
    summary:
      "Заметки сжимаются слоями: выдержки, выделение главного, акценты, краткий конспект. Каждый слой делается только тогда, когда заметка снова понадобилась.",
    tags: ["pkm", "заметки"],
    daysAgo: 20,
  },
  {
    key: "pgvector",
    type: "link",
    para: "project",
    sourceUrl: "https://github.com/pgvector/pgvector",
    title: "pgvector: векторный поиск прямо в Postgres",
    summary:
      "Расширение Postgres для хранения эмбеддингов и поиска ближайших соседей. Поддерживает индексы HNSW и IVFFlat, косинусное и евклидово расстояние.",
    tags: ["postgres", "поиск", "ии"],
    daysAgo: 14,
  },
  {
    key: "rrf",
    type: "link",
    para: "project",
    sourceUrl: "https://learn.microsoft.com/en-us/azure/search/hybrid-search-ranking",
    title: "Гибридный поиск и Reciprocal Rank Fusion",
    summary:
      "Полнотекстовый и векторный поиск дают разные списки. RRF объединяет их по позициям, а не по баллам, поэтому не нужно нормализовать несравнимые оценки.",
    tags: ["поиск", "ии"],
    daysAgo: 13,
  },
  {
    key: "grammy",
    type: "link",
    para: "resource",
    sourceUrl: "https://grammy.dev/guide/deployment-types",
    title: "grammY: long polling или вебхуки",
    summary:
      "Для локальной разработки проще long polling, для продакшена вебхук: Telegram сам присылает обновления, и не нужен постоянно открытый запрос.",
    tags: ["telegram", "разработка"],
    daysAgo: 9,
  },
  {
    key: "docker-vps",
    type: "telegram_post",
    para: "area",
    sourceUrl: "https://t.me/devops_ru/1",
    rawText:
      "Пост про то, как уместить несколько сервисов на одном маленьком VPS через Docker Compose",
    title: "Несколько сервисов на маленьком VPS",
    summary:
      "Ограничивать память контейнерам, держать одну базу на все проекты и не ставить тяжёлые панели управления, если на сервере 4 ГБ памяти.",
    tags: ["devops", "vps"],
    daysAgo: 6,
  },
  {
    key: "idea-digest",
    type: "note",
    kind: "idea",
    para: "inbox",
    rawText:
      "а что если бот раз в неделю присылает 3 забытые заметки, связанные с тем, что я сохранял на этой неделе",
    title: "Еженедельная подборка забытых заметок",
    summary:
      "Идея: раз в неделю бот присылает три старые заметки, связанные с новыми сохранениями.",
    tags: ["идея", "recall"],
    daysAgo: 5,
  },
  {
    key: "idea-graph",
    type: "voice",
    kind: "idea",
    para: "project",
    rawText:
      "Короче, мысль такая: для графа знакомств не надо заставлять вводить людей руками, пусть ИИ сам вытаскивает имена из заметок и предлагает связать",
    title: "Люди из заметок без ручного ввода",
    summary:
      "ИИ сам находит имена в заметках и предлагает добавить человека и связь, вместо ручного ввода.",
    tags: ["идея", "граф людей", "recall"],
    daysAgo: 4,
  },
  {
    key: "meet-aziz",
    type: "note",
    kind: "contact",
    para: "area",
    rawText:
      "Познакомился с Азизом на митапе по Go. Он тимлид в Uzum, знает всех в финтехе, обещал свести с Дилшод по платежам",
    title: "Знакомство с Азизом на митапе",
    summary:
      "Азиз, тимлид в Uzum, знает людей в финтехе и может познакомить с Дилшод, которая занимается платежами.",
    tags: ["нетворкинг", "финтех"],
    daysAgo: 12,
    people: ["Азиз Каримов", "Дилшод Рахимова"],
  },
  {
    key: "lunch-malika",
    type: "voice",
    para: "area",
    rawText:
      "Обед с Маликой. Она делает дизайн для стартапов, ищет проекты на фрилансе. Её подруга Нигора работает продактом в Яндексе",
    title: "Обед с Маликой",
    summary:
      "Малика делает дизайн для стартапов и открыта к фрилансу. Её подруга Нигора работает продактом в Яндексе.",
    tags: ["нетворкинг", "дизайн"],
    daysAgo: 8,
    people: ["Малика Юсупова", "Нигора Алиева"],
  },
  {
    key: "task-vps",
    type: "note",
    kind: "task",
    para: "project",
    rawText: "настроить бэкапы базы на VPS до запуска Recall",
    title: "Настроить бэкапы базы на VPS",
    summary: "Задача: ежедневный дамп Postgres и хранение копий вне сервера до запуска Recall.",
    tags: ["devops", "recall"],
    daysAgo: 3,
  },
  {
    key: "remind-aziz",
    type: "note",
    kind: "reminder",
    para: "inbox",
    rawText: "напомни в пятницу написать Азизу про знакомство с Дилшод",
    title: "Написать Азизу про знакомство",
    summary: "Напоминание: в пятницу написать Азизу и попросить познакомить с Дилшод.",
    tags: ["нетворкинг"],
    daysAgo: 2,
    people: ["Азиз Каримов"],
    remindInDays: 3,
  },
  {
    key: "remind-book",
    type: "voice",
    kind: "reminder",
    para: "inbox",
    rawText: "через неделю напомни дочитать Building a Second Brain",
    title: "Дочитать «Building a Second Brain»",
    summary: "Напоминание через неделю: дочитать книгу Тьяго Форте.",
    tags: ["pkm", "книги"],
    daysAgo: 1,
    remindInDays: 6,
  },
  {
    key: "thought-burnout",
    type: "note",
    kind: "note",
    para: "area",
    rawText:
      "заметил что выгораю когда всё срочно и нет ТЗ. надо каждую задачу начинать с одного абзаца: что хотим получить и как поймём что готово",
    title: "Каждая задача начинается с абзаца «что и как проверить»",
    summary:
      "Чтобы не выгорать от хаоса, каждую задачу начинать с короткого описания результата и критерия готовности.",
    tags: ["продуктивность", "работа"],
    daysAgo: 10,
  },
  {
    key: "rag",
    type: "link",
    para: "resource",
    sourceUrl: "https://www.anthropic.com/news/contextual-retrieval",
    title: "Contextual Retrieval: как улучшить RAG",
    summary:
      "Перед индексацией каждому фрагменту добавляют короткий контекст из всего документа. Вместе с BM25 и реранкингом это заметно снижает число промахов поиска.",
    tags: ["ии", "поиск", "rag"],
    daysAgo: 16,
  },
  {
    key: "old-archive",
    type: "link",
    para: "archive",
    sourceUrl: "https://laravel.com/docs/queues",
    title: "Очереди в Laravel",
    summary:
      "Документация по очередям Laravel: драйверы, повторные попытки, неудачные задачи. Сохранено для рабочего проекта.",
    tags: ["php", "разработка"],
    daysAgo: 40,
  },
];

export interface DemoPerson {
  name: string;
  aliases?: string[];
  howMet?: string;
  /** false: known only through someone else. */
  knownDirectly?: boolean;
  notes: string;
  tags: string[];
}

export const DEMO_PEOPLE: DemoPerson[] = [
  {
    name: "Азиз Каримов",
    aliases: ["Азиз"],
    howMet: "Митап по Go, ноябрь",
    notes: "Тимлид в Uzum. Знает многих в финтехе.",
    tags: ["финтех", "go"],
  },
  {
    name: "Дилшод Рахимова",
    knownDirectly: false,
    aliases: ["Дилшод"],
    notes: "Продакт по платежам. Знакома с Азизом.",
    tags: ["финтех", "платежи"],
  },
  {
    name: "Малика Юсупова",
    aliases: ["Малика"],
    howMet: "Однокурсница",
    notes: "Продуктовый дизайнер, берёт фриланс.",
    tags: ["дизайн"],
  },
  {
    name: "Нигора Алиева",
    knownDirectly: false,
    aliases: ["Нигора"],
    notes: "Продакт в Яндексе, подруга Малики.",
    tags: ["продукт"],
  },
  {
    name: "Тимур Ахмедов",
    aliases: ["Тимур"],
    howMet: "Бывший коллега",
    notes: "DevOps, помогает с серверами. Дружит с Азизом.",
    tags: ["devops"],
  },
  {
    name: "Камола Насырова",
    knownDirectly: false,
    aliases: ["Камола"],
    notes: "Инвестор в ранние стартапы. Знает Дилшод по работе.",
    tags: ["инвестиции", "финтех"],
  },
];

/** Undirected acquaintances; strength 1 = знакомы, 3 = близко. */
export const DEMO_EDGES: [string, string, string, 1 | 2 | 3][] = [
  ["Азиз Каримов", "Дилшод Рахимова", "коллеги по финтеху", 2],
  ["Малика Юсупова", "Нигора Алиева", "подруги", 3],
  ["Тимур Ахмедов", "Азиз Каримов", "друзья", 3],
  ["Дилшод Рахимова", "Камола Насырова", "работали вместе", 2],
  ["Малика Юсупова", "Тимур Ахмедов", "знакомы", 1],
];
