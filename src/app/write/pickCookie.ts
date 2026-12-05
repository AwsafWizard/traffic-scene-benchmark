/**
 * Cookie holding the topic and subtype the setter last picked on the write page,
 * as "assignmentId.subtypeId". The page reads it so a new question starts where
 * the last one left off, until the setter picks something else.
 */
export const PICK_COOKIE = "write_pick";
