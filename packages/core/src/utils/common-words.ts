// ============================================================================
// Vault — Common Words
// English words that a question has, but that say nothing about its subject.
// ============================================================================

const COMMON_WORDS = new Set(`
  a about after all also am an and any anyone are as at be because been before but by can could did do does doing done
  for from get gets getting go had has have having he how i if in into is it its just keep keeps may me my no not now
  of off on once one or our out over own people person she should so some someone something than that the their them
  then there these they thing things this those to too under until up us use used very want was we were what when where
  which while who why will with would you your
  aren couldn d didn doesn don hadn hasn haven isn ll re s shouldn t ve wasn weren won wouldn
`.trim().split(/\s+/));

/** Whether a word, in lower case, is one of them. Also the pieces of "don't" and "what's". */
export function isCommonWord(word: string): boolean {
  return COMMON_WORDS.has(word);
}
