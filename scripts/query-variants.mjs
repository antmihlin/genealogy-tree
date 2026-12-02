#!/usr/bin/env node
/**
 * query-variants.mjs
 * Deterministic, zero-dependency Eastern European genealogy query-variant generator.
 * Usage:
 *   node scripts/query-variants.mjs <surname> [givenName] [patronymic] [--json]
 */

const NAME_GROUPS = [
  {
    keys: ['ефим', 'хаскель', 'хацкель', 'хайкель', 'khaskel', 'khatskel', 'efim', 'yefim'],
    variants: {
      cyrillic: ['Ефим', 'Хаскель', 'Хацкель', 'Хайкель', 'Ехим', 'Юхим', 'Хаскел'],
      polish: ['Chaskiel', 'Chackiel', 'Jefim', 'Efim'],
      latin: ['Efim', 'Yefim', 'Khaskel', 'Khatskel', 'Chaskel', 'Haskel', 'Chatzkel'],
    },
    note: 'Двойное еврейское/русифицированное имя (Ефим ↔ Хаскель/Хацкель).',
  },
  {
    keys: ['моисей', 'мовша', 'мойше', 'moisey', 'movsha', 'moyshe'],
    variants: {
      cyrillic: ['Моисей', 'Мовша', 'Мойша', 'Мойсей', 'Мусей', 'Моісей'],
      polish: ['Mojżesz', 'Moszko', 'Mowsza', 'Mojsze'],
      latin: ['Moisey', 'Moisei', 'Movsha', 'Mowsza', 'Moyshe', 'Moses', 'Mojzesz'],
    },
    note: 'Традиционное соответствие в Российской империи и Беларуси: Моисей ↔ Мовша.',
  },
  {
    keys: ['юра', 'иуда', 'юда', 'юдка', 'юрий', 'yura', 'iuda', 'yuda'],
    variants: {
      cyrillic: ['Юра', 'Иуда', 'Юда', 'Юдка', 'Юрий', 'Юдель', 'Идель', 'Юрко'],
      polish: ['Juda', 'Judka', 'Jura', 'Jerzy'],
      latin: ['Yura', 'Iuda', 'Yuda', 'Juda', 'Yudka', 'Judel', 'Yuri', 'Yuriy'],
    },
    note: 'Возможна русификация еврейского имени Иуда/Юда/Юдель в бытовое «Юра»/«Юрий».',
  },
  {
    keys: ['люба', 'либа', 'лейба', 'лэйба', 'любовь', 'lyuba', 'liba', 'leiba', 'leyba'],
    variants: {
      cyrillic: ['Люба', 'Либа', 'Любовь', 'Любов', 'Лэйба', 'Лейба', 'Лейб', 'Лев'],
      polish: ['Liba', 'Luba', 'Lubow', 'Lejba', 'Lejb', 'Lew'],
      latin: ['Lyuba', 'Luba', 'Liba', 'Lyubov', 'Leiba', 'Leyba', 'Lejba', 'Leib'],
    },
    note: 'ВАЖНО (проверка гендерной гипотезы): жен. идиш «Либа» (русиф. Люба/Любовь) vs муж. «Лейба/Лэйба» (русиф. Лев). Проверять оба варианта!',
  },
  {
    keys: ['соломон', 'залман', 'шлойма', 'шломо', 'solomon', 'zalman', 'shloyma'],
    variants: {
      cyrillic: ['Соломон', 'Залман', 'Зальман', 'Шлойма', 'Шломо', 'Саломон'],
      polish: ['Salomon', 'Zalman', 'Szloma', 'Szlojma'],
      latin: ['Solomon', 'Salomon', 'Zalman', 'Shloyma', 'Shlomo', 'Szloma'],
    },
    note: 'Еврейские соответствия: Соломон ↔ Залман / Шлойма.',
  },
  {
    keys: ['онуфрий', 'ануфрий', 'онофрий', 'анофрий', 'онуфрій', 'онопрій', 'оноприй', 'onufriy', 'onufry', 'onopriy'],
    variants: {
      cyrillic: ['Онуфрий', 'Онопрій', 'Оноприй', 'Ануфрий', 'Онофрий', 'Анофрий', 'Онуфрій', 'Ануфрый'],
      polish: ['Onufry', 'Anufry', 'Onopry'],
      latin: ['Onufriy', 'Anufriy', 'Onufry', 'Onufrii', 'Anufry', 'Onopriy', 'Onoprii'],
    },
    note: 'В документах XIX–XX вв. частая чередуемость начальных О/А (Онуфрий/Ануфрий) и укр. формы Онопрій/Оноприй.',
  },
  {
    keys: ['никифор', 'никофор', 'ничипір', 'ничипор', 'микифор', 'nikifor', 'nyczypir'],
    variants: {
      cyrillic: ['Никифор', 'Никофор', 'Ничипір', 'Ничипор', 'Нечипор', 'Микифор', 'Никифір'],
      polish: ['Nikifor', 'Nyczypor', 'Nyczypir'],
      latin: ['Nikifor', 'Nikofor', 'Nychypir', 'Nychypor', 'Nechypor'],
    },
    note: 'В украинских документах имя Никифор часто встречается как Ничипір / Ничипор (отчество Ничипорович / Никифорович).',
  },
  {
    keys: ['иосиф', 'осип', 'юзеф', 'йосип', 'iosif', 'osip', 'jozef', 'józef'],
    variants: {
      cyrillic: ['Иосиф', 'Осип', 'Йосип', 'Юзеф', 'Іосіф', 'Іосиф', 'Есип'],
      polish: ['Józef', 'Jozef', 'Osip'],
      latin: ['Iosif', 'Osip', 'Yosip', 'Jozef', 'Józef', 'Josef', 'Joseph'],
    },
    note: 'Польское Józef в советских документах и отчествах передавалось как Иосиф/Осип.',
  },
  {
    keys: ['кузьма', 'козьма', 'kuzma', 'kozma'],
    variants: {
      cyrillic: ['Кузьма', 'Козьма', 'Кузма'],
      polish: ['Kuźma', 'Kuzma', 'Koźma'],
      latin: ['Kuzma', 'Kozma', 'Kuz’ma'],
    },
    note: 'В дореволюционных православных метриках обычно записывалось как «Козьма».',
  },
  {
    keys: ['анфиса', 'амфиса', 'anfisa'],
    variants: {
      cyrillic: ['Анфиса', 'Амфиса', 'Анфіса', 'Анфисья'],
      polish: ['Anfisa'],
      latin: ['Anfisa', 'Amphisa'],
    },
  },
  {
    keys: ['виктор', 'віктор', 'viktor', 'wiktor'],
    variants: {
      cyrillic: ['Виктор', 'Віктор'],
      polish: ['Wiktor'],
      latin: ['Viktor', 'Victor', 'Wiktor'],
    },
  },
  {
    keys: ['ольга', 'вольга', 'olga', 'olha'],
    variants: {
      cyrillic: ['Ольга', 'Вольга'],
      polish: ['Olga'],
      latin: ['Olga', 'Olha', 'Wolga'],
    },
  },
  {
    keys: ['татьяна', 'тетяна', 'таццяна', 'tatyana', 'tatiana'],
    variants: {
      cyrillic: ['Татьяна', 'Тетяна', 'Таццяна', 'Татиана'],
      polish: ['Tatiana'],
      latin: ['Tatyana', 'Tatiana', 'Tetiana'],
    },
  },
  {
    keys: ['лидия', 'лідія', 'лідзія', 'lidiya', 'lidia', 'lidia'],
    variants: {
      cyrillic: ['Лидия', 'Лідія', 'Лідзія', 'Лидея'],
      polish: ['Lidia', 'Lidja'],
      latin: ['Lidiya', 'Lidia', 'Lidiia', 'Lidija'],
    },
  },
  {
    keys: ['евгений', 'євген', 'євгеній', 'яўген', 'evgeny', 'evgeniy'],
    variants: {
      cyrillic: ['Евгений', 'Євген', 'Євгеній', 'Яўген', 'Евгений'],
      polish: ['Eugeniusz'],
      latin: ['Evgeny', 'Evgeniy', 'Yevgeny', 'Yevhen', 'Eugeniusz'],
    },
  },
  {
    keys: ['сергей', 'сергій', 'сяргей', 'sergey', 'sergei'],
    variants: {
      cyrillic: ['Сергей', 'Сергій', 'Сяргей', 'Сергий'],
      polish: ['Sergiusz'],
      latin: ['Sergey', 'Sergei', 'Serhii', 'Siarhei', 'Sergiusz'],
    },
  },
  {
    keys: ['елена', 'олена', 'алена', 'elena', 'olena'],
    variants: {
      cyrillic: ['Елена', 'Олена', 'Алена', 'Алёна'],
      polish: ['Helena', 'Elena'],
      latin: ['Elena', 'Yelena', 'Olena', 'Helena'],
    },
  },
  {
    keys: ['александр', 'олександр', 'аляксандр', 'aleksandr', 'alexander'],
    variants: {
      cyrillic: ['Александр', 'Олександр', 'Аляксандр'],
      polish: ['Aleksander'],
      latin: ['Aleksandr', 'Alexander', 'Oleksandr', 'Aliaksandr', 'Aleksander'],
    },
  },
];

const SURNAME_GROUPS = [
  {
    keys: ['брогарник', 'броварник', 'брагарник', 'брогарнік', 'brogarnik', 'brovarnik', 'browarnik'],
    variants: {
      cyrillic: ['Брогарник', 'Броварник', 'Брагарник', 'Браварник', 'Брогарнік', 'Броварнік', 'Брогарнык'],
      polish: ['Browarnik', 'Broharnik', 'Brogarnik'],
      latin: ['Brogarnik', 'Broharnik', 'Brovarnik', 'Browarnik', 'Bragarnik', 'Brovarnyk'],
      phonetic: ['Брогарник (г↔в: Броварник)', 'Брогарник (о↔а: Брагарник)'],
    },
    note: 'Редкая фамилия (проф. «пивовар/винокур»). Частая рукописная и фонетическая мена «г»/«в» и «о»/«а».',
  },
  {
    keys: ['чарупа', 'чорупа', 'черупа', 'чарупо', 'charupa', 'czarupa'],
    variants: {
      cyrillic: ['Чарупа', 'Чорупа', 'Черупа', 'Чарупо', 'Чорупо', 'Щарупа'],
      polish: ['Czarupa', 'Czorupa', 'Czerupa'],
      latin: ['Charupa', 'Chorupa', 'Tcharupa', 'Czarupa', 'Tscharupa'],
      phonetic: ['Чарупа (а↔о: Чорупа)', 'Чарупа (а↔е: Черупа)'],
    },
    note: 'Редкая фамилия; проверять аканье/оканье (Чарупа/Чорупа) и возможные диалектные формы с «-о».',
  },
  {
    keys: ['манита', 'монита', 'маніта', 'моніта', 'маныта', 'manita', 'monita'],
    variants: {
      cyrillic: ['Манита', 'Монита', 'Маніта', 'Моніта', 'Маныта', 'Моныта', 'Манито'],
      polish: ['Manita', 'Monita'],
      latin: ['Manita', 'Monita', 'Manyta'],
      phonetic: ['Манита (а↔о: Монита)', 'Манита (и↔ы/і: Маныта/Маніта)'],
    },
    note: 'Проверять фонетическое а↔о и украинско-белорусское «і»/«и».',
  },
  {
    keys: ['крупенин', 'крупенина', 'крупенін', 'крупеніна', 'krupenin', 'krupienin'],
    variants: {
      cyrillic: ['Крупенин', 'Крупенина', 'Крупенін', 'Крупеніна', 'Крупенен', 'Крупянин', 'Крупеньин'],
      polish: ['Krupienin', 'Krupienina', 'Krupenin', 'Krupenina'],
      latin: ['Krupenin', 'Krupienin', 'Krupenina', 'Kruppenin'],
      phonetic: ['Крупенин (е↔я/и: Крупянин)', 'Крупенин (е↔і/ь: Крупеньин)'],
    },
    note: 'В польских/литовско-белорусских списках передаётся через смягчение «pie» (Krupienin).',
  },
  {
    keys: ['левандовская', 'левандовский', 'левандовська', 'левандовський', 'левандоўская', 'левандоўскі', 'lewandowska', 'lewandowski'],
    variants: {
      cyrillic: ['Левандовская', 'Левандовский', 'Левандовська', 'Левандовський', 'Левандоўская', 'Левандоўскі', 'Ливандовская', 'Левандавская'],
      polish: ['Lewandowska', 'Lewandowski'],
      latin: ['Lewandowska', 'Lewandowski', 'Levandovskaya', 'Levandovskiy', 'Levandovska', 'Lewandowskaja'],
      phonetic: ['Левандовская (е↔и: Ливандовская)'],
    },
    note: 'В польских базах искать без окончания женского рода или с мужским «Lewandowski» при поиске семьи.',
  },
  {
    keys: ['сорокина', 'сорокин', 'сорокіна', 'сорокін', 'sorokina', 'sorokin'],
    variants: {
      cyrillic: ['Сорокина', 'Сорокин', 'Сорокіна', 'Сорокін', 'Сарокина', 'Сарокин'],
      polish: ['Sorokina', 'Sorokin', 'Sarokina'],
      latin: ['Sorokina', 'Sorokin', 'Sarokina', 'Sorockina'],
      phonetic: ['Сорокина (о↔а: Сарокина)'],
    },
  },
];

const CYR_TO_LAT = {
  а: 'a', б: 'b', в: 'v', г: 'g', ґ: 'g', д: 'd', е: 'e', ё: 'e', є: 'ye',
  ж: 'zh', з: 'z', и: 'i', і: 'i', ї: 'yi', й: 'y', к: 'k', л: 'l', м: 'm',
  н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ў: 'w', ф: 'f',
  х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '',
  э: 'e', ю: 'yu', я: 'ya',
};

const CYR_TO_POLISH = {
  а: 'a', б: 'b', в: 'w', г: 'h', ґ: 'g', д: 'd', е: 'e', ё: 'io', є: 'je',
  ж: 'ż', з: 'z', и: 'i', і: 'i', ї: 'ji', й: 'j', к: 'k', л: 'l', м: 'm',
  н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ў: 'ł', ф: 'f',
  х: 'ch', ц: 'c', ч: 'cz', ш: 'sz', щ: 'szcz', ъ: '', ы: 'y', ь: '',
  э: 'e', ю: 'ju', я: 'ja',
};

const CYR_TO_AROLSEN = {
  ...CYR_TO_LAT,
  в: 'w', г: 'h', ж: 'sch', й: 'j', х: 'ch', ц: 'z', ч: 'tsch', ш: 'sch', щ: 'schtsch', ю: 'ju', я: 'ja',
};

function capitalize(str) {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function transliterate(word, map) {
  let out = '';
  const lower = word.toLowerCase();
  for (const ch of lower) {
    out += map[ch] !== undefined ? map[ch] : ch;
  }
  return capitalize(out);
}

function stripPolishDiacritics(str) {
  const map = { ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z',
                Ą: 'A', Ć: 'C', Ę: 'E', Ł: 'L', Ń: 'N', Ó: 'O', Ś: 'S', Ź: 'Z', Ż: 'Z' };
  return str.replace(/[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/g, (c) => map[c] || c);
}

function generateAlgorithmicCyrillicVariants(word, isSurname = false) {
  const cyrillic = new Set([word]);
  const phonetic = new Set();
  const lower = word.toLowerCase();

  // Ukrainian / Belarusian orthographic equivalents
  cyrillic.add(capitalize(lower.replace(/и/g, 'і')));
  cyrillic.add(capitalize(lower.replace(/и/g, 'ы')));
  cyrillic.add(capitalize(lower.replace(/е/g, 'є')));
  cyrillic.add(capitalize(lower.replace(/ё/g, 'е')));

  // Slavic surname gender suffixes
  if (isSurname) {
    if (lower.endsWith('ский')) {
      const stem = word.slice(0, -4);
      cyrillic.add(`${stem}ская`);
      cyrillic.add(`${stem}ський`);
      cyrillic.add(`${stem}ська`);
      cyrillic.add(`${stem}скі`);
    } else if (lower.endsWith('ская')) {
      const stem = word.slice(0, -4);
      cyrillic.add(`${stem}ский`);
      cyrillic.add(`${stem}ська`);
      cyrillic.add(`${stem}ський`);
      cyrillic.add(`${stem}ская`);
    } else if (lower.endsWith('ин') && !lower.endsWith('нин')) {
      cyrillic.add(`${word}а`);
    } else if (lower.endsWith('ина')) {
      cyrillic.add(word.slice(0, -1));
    }

    // Single-letter handwriting/phonetic swaps (bounded, for OCR/handwritten indices)
    for (let i = 0; i < lower.length; i++) {
      const ch = lower[i];
      if (ch === 'г') phonetic.add(capitalize(lower.slice(0, i) + 'в' + lower.slice(i + 1)));
      else if (ch === 'в') phonetic.add(capitalize(lower.slice(0, i) + 'г' + lower.slice(i + 1)));
      else if (ch === 'о') phonetic.add(capitalize(lower.slice(0, i) + 'а' + lower.slice(i + 1)));
      else if (ch === 'а' && i > 0) phonetic.add(capitalize(lower.slice(0, i) + 'о' + lower.slice(i + 1)));
    }
  }

  return {
    cyrillic: [...cyrillic].filter(Boolean),
    phonetic: [...phonetic].filter(Boolean),
  };
}

function buildMatrixForTerm(term, dictionary, isSurname = false) {
  const clean = term.trim();
  const lower = clean.toLowerCase();
  const match = dictionary.find((entry) => entry.keys.includes(lower));

  const cyrillic = new Set([clean]);
  const polish = new Set();
  const latin = new Set();
  const phonetic = new Set();
  const notes = [];

  if (match) {
    for (const v of match.variants.cyrillic || []) cyrillic.add(v);
    for (const v of match.variants.polish || []) {
      polish.add(v);
      const plain = stripPolishDiacritics(v);
      if (plain !== v) polish.add(plain);
    }
    for (const v of match.variants.latin || []) latin.add(v);
    for (const v of match.variants.phonetic || []) phonetic.add(v);
    if (match.note) notes.push(match.note);
  }

  const alg = generateAlgorithmicCyrillicVariants(clean, isSurname);
  for (const v of alg.cyrillic) cyrillic.add(v);
  for (const v of alg.phonetic) {
    if (!cyrillic.has(v)) phonetic.add(v);
  }

  // Generate transliterations if input is Cyrillic
  if (/[а-яёіїєўґ]/i.test(clean)) {
    const pol = transliterate(clean, CYR_TO_POLISH);
    polish.add(pol);
    polish.add(stripPolishDiacritics(pol));
    latin.add(transliterate(clean, CYR_TO_LAT));
    latin.add(transliterate(clean, CYR_TO_AROLSEN));
  } else {
    latin.add(clean);
    polish.add(clean);
    polish.add(stripPolishDiacritics(clean));
  }

  return {
    input: clean,
    cyrillic: [...cyrillic],
    polish: [...polish],
    latin: [...latin],
    phonetic: [...phonetic],
    notes,
  };
}

function printHelp() {
  console.log(`Usage:
  node scripts/query-variants.mjs <surname> [givenName] [patronymic] [--json]

Examples:
  node scripts/query-variants.mjs "Брогарник" "Виктор"
  node scripts/query-variants.mjs "Крупенин" "Ефим" "Моисеевич"
  node scripts/query-variants.mjs "Левандовская" "Ольга" --json`);
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
    printHelp();
    process.exit(args.length === 0 ? 1 : 0);
  }

  const jsonMode = args.includes('--json');
  const positional = args.filter((a) => !a.startsWith('--'));
  const [surname, givenName = '', patronymic = ''] = positional;

  if (!surname) {
    printHelp();
    process.exit(1);
  }

  const surnameMatrix = buildMatrixForTerm(surname, SURNAME_GROUPS, true);
  const givenMatrix = givenName ? buildMatrixForTerm(givenName, NAME_GROUPS, false) : null;
  const patronymicMatrix = patronymic ? buildMatrixForTerm(patronymic, NAME_GROUPS, false) : null;

  const combinedQueries = [];
  if (givenMatrix) {
    const topCyrS = surnameMatrix.cyrillic.slice(0, 5);
    const topCyrG = givenMatrix.cyrillic.slice(0, 5);
    for (const s of topCyrS) {
      for (const g of topCyrG) {
        if (combinedQueries.length < 24) {
          combinedQueries.push(`${s} ${g}`);
        }
      }
    }
    const topLatS = surnameMatrix.latin.slice(0, 3);
    const topLatG = givenMatrix.latin.slice(0, 3);
    for (const s of topLatS) {
      for (const g of topLatG) {
        if (combinedQueries.length < 36) {
          combinedQueries.push(`${g} ${s}`);
        }
      }
    }
  }

  const output = {
    surname: surnameMatrix,
    givenName: givenMatrix,
    patronymic: patronymicMatrix,
    combinedQueries: [...new Set(combinedQueries)],
  };

  if (jsonMode) {
    console.log(JSON.stringify(output, null, 2));
    return;
  }

  console.log('=== МАТРИЦА ПОИСКОВЫХ ВАРИАНТОВ (ВОСТОЧНАЯ ЕВРОПА) ===');
  console.log(`\n[Фамилия]: ${surnameMatrix.input}`);
  console.log(`  RU/UK/BE кириллица : ${surnameMatrix.cyrillic.join(', ')}`);
  console.log(`  Польская орфография: ${surnameMatrix.polish.join(', ')}`);
  console.log(`  Латиница / Arolsen : ${surnameMatrix.latin.join(', ')}`);
  if (surnameMatrix.phonetic.length) {
    console.log(`  Искажения (фонет.) : ${surnameMatrix.phonetic.join('; ')}`);
  }
  for (const n of surnameMatrix.notes) console.log(`  * Примечание       : ${n}`);

  if (givenMatrix) {
    console.log(`\n[Имя]: ${givenMatrix.input}`);
    console.log(`  RU/UK/BE кириллица : ${givenMatrix.cyrillic.join(', ')}`);
    console.log(`  Польская орфография: ${givenMatrix.polish.join(', ')}`);
    console.log(`  Латиница / JewishGen: ${givenMatrix.latin.join(', ')}`);
    for (const n of givenMatrix.notes) console.log(`  * Примечание       : ${n}`);
  }

  if (patronymicMatrix) {
    console.log(`\n[Отчество / Вариант имени отца]: ${patronymicMatrix.input}`);
    console.log(`  Варианты           : ${patronymicMatrix.cyrillic.join(', ')}`);
    console.log(`  Латиница           : ${patronymicMatrix.latin.join(', ')}`);
  }

  if (output.combinedQueries.length > 0) {
    console.log('\n[Готовые поисковые пары (скопировать в форму базы)]:');
    output.combinedQueries.forEach((q, idx) => {
      console.log(`  ${String(idx + 1).padStart(2, ' ')}. ${q}`);
    });
  }
  console.log('');
}

main();
