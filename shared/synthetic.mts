// A precaution only. This cannot establish that a message is fictional.
export function hasContactDetails(text: string) {
  return /@|https?:\/\/|(?:\d[ .()-]*){10}/i.test(text);
}
