/**
 * In Italian the word in front of a number loses its vowel when the number starts with one: "al 50%",
 * but "all'80%". Of the numbers up to 99 those are 1, 8, 11 and 80 to 89. A text writes
 * `{{percent, al}}` for it, and the value may also be a day such as "8 gen".
 */
const STARTS_WITH_VOWEL = /^(1|8|11|8\d)(?!\d)/

const WORDS = { al: "all'", il: "l'" }

export const ELISIONS = Object.entries(WORDS).map(
  ([word, short]) =>
    [
      word,
      (value: unknown) =>
        (STARTS_WITH_VOWEL.test(String(value)) ? short : `${word} `) + String(value),
    ] as const,
)
