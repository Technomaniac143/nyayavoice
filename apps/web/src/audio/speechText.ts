// Prepares on-screen text for the browser's speech engine (SRS-C-011).
// Some voices (notably several Windows and Indic voices) read punctuation aloud, e.g.
// "What happened question mark", or "quote" around quoted words. The screen keeps its
// punctuation. The spoken version is split into sentences with the vocalised marks
// removed, and each sentence becomes its own utterance, so the pauses still fall where
// the punctuation was.

/** Sentence-ending marks across our scripts: . ? ! and the Devanagari/Odia danda । ॥ */
const SENTENCE_END = /([.?!।॥]+)(?=\s|$)/g;

/** Marks that engines tend to vocalise. Apostrophes are removed only at word edges, so Odia କ’ଣ keeps its internal ’. */
const SPOKEN_AS_WORDS = /[?!"“”«»„…:;()[\]{}<>*_#|~^]/g;
const EDGE_QUOTES = /(^|\s)['‘’]+|['‘’]+(?=\s|$)/g;

export function toSpokenSentences(text: string): string[] {
  return text
    .normalize('NFC')
    .replace(SENTENCE_END, '$1\n')
    .split('\n')
    .map((s) =>
      s
        .replace(/[.।॥]+$/, '') // a full stop or danda at the end only marks the pause, which the split already gives
        .replace(SPOKEN_AS_WORDS, ' ')
        .replace(/(^|\s)[-–—/]+(?=\s|$)/g, '$1, ') // a lone dash or slash (e.g. in a spelled-out reference) becomes a pause, not "dash"
        .replace(EDGE_QUOTES, '$1')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter((s) => /[\p{L}\p{N}]/u.test(s));
}
