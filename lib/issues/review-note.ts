export const MAX_REVIEW_NOTE_LENGTH = 2000;

export function isReviewNote(note: unknown): note is string {
  return typeof note === "string" && note.length <= MAX_REVIEW_NOTE_LENGTH && note.trim().length > 0;
}
